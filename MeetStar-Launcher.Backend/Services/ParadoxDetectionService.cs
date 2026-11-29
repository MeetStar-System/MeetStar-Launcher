using MeetStar_Launcher.Backend.Models;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>Paradox Development Studio 作品的探测参数：Steam AppId、展示名、主程序文件名。</summary>
public record ParadoxGame(int AppId, string Name, string ExecutableName);

/// <summary>
/// 自动探测本机已安装的 P 社游戏。探测只返回候选，不入库——
/// 是否收录、如何改名仍由前端与用户决定。
/// 探测路径：注册表定位 Steam → libraryfolders.vdf 枚举库 → 逐库两条匹配路径：
/// 精确表按 AppId 命中后用官方 exe 名，标题表按 manifest 的 name / installdir 归一化比对。
/// </summary>
public class ParadoxDetectionService
{
    /// <summary>
    /// PDS 正传作品清单（不含 DLC）。给了 AppId 就能拿到官方 exe 名，命中即用、不用猜，
    /// 所以这条路径先跑。EU5 的 exe 名按惯例先行假设，未装到就探测不到，无副作用。
    /// </summary>
    private static readonly ParadoxGame[] KnownGames =
    [
        new(281990, "Stellaris", "stellaris.exe"),
        new(1158310, "Crusader Kings III", "ck3.exe"),
        new(203770, "Crusader Kings II", "CK2game.exe"),
        new(236850, "Europa Universalis IV", "eu4.exe"),
        new(3450310, "Europa Universalis V", "eu5.exe"),
        new(394360, "Hearts of Iron IV", "hoi4.exe"),
        new(529340, "Victoria 3", "victoria3.exe"),
        new(42960, "Victoria II", "victoria2.exe"),
        new(859580, "Imperator: Rome", "imperator.exe"),
    ];

    /// <summary>
    /// 发行商作品（含 PDS 正传，精确表会先命中，重复项自然被跳过）。
    /// 为这些作品维护 AppId 表不现实：区域版本、重制版、合集版各有各的 AppId 与写法，
    /// 而且发行商作品没有稳定的官方 exe 名。这里只记标题，靠 manifest 的 name / installdir 认游戏。
    /// </summary>
    private static readonly string[] Titles =
    [
        "A Game of Dwarves",
        "Academia School Simulator",
        "Across the Obelisk",
        "Afterworld",
        "Age of Wonders",
        "Age of Wonders 4",
        "Age of Wonders II",
        "Age of Wonders III",
        "Age of Wonders Planetfall",
        "Age of Wonders Shadow Magic",
        "Ancient Space",
        "Arsenal of Democracy A Hearts of Iron Game",
        "BATTLETECH",
        "Cities in Motion",
        "Cities in Motion 2",
        "Cities Skylines",
        "Cities Skylines II",
        "Crusader Kings Complete",
        "Crusader Kings II",
        "Crusader Kings III",
        "Crusaders Thy Kingdom Come",
        "Darkest Hour A Hearts of Iron Game",
        "Empire of Sin",
        "Europa Universalis III Complete",
        "Europa Universalis III Divine Wind",
        "Europa Universalis IV",
        "Europa Universalis V",
        "Europa Universalis Rome - Gold Edition",
        "For The Glory A Europa Universalis Game",
        "FOUNDRY",
        "Galaxy of Pen & Paper +1",
        "Guardians of the Wild Sky",
        "Hearts of Iron 2 Complete",
        "Hearts of Iron III",
        "Hearts of Iron III Semper Fi",
        "Hearts of Iron IV",
        "Ice Lakes",
        "Imperator Rome",
        "Impire",
        "King Arthur",
        "King Arthur - The Role-playing Wargame",
        "King Arthur Fallen Champions",
        "King Arthur II",
        "Knights of Honor",
        "Knights of Pen and Paper +1 Edition",
        "Knights of Pen and Paper 2",
        "Knights of Pen and Paper 2 Free Edition",
        "LEGO Skylines",
        "Magicka",
        "Magicka 2",
        "Majesty 2",
        "Majesty 2 Collection",
        "Majesty Gold HD",
        "March of the Eagles",
        "Millennia",
        "NECROPOLIS BRUTAL EDITION",
        "Premium Pool Arena",
        "Prison Architect",
        "Prison Architect 2",
        "Race Arcade",
        "Sengoku",
        "Shadowrun Dragonfall - Director's Cut",
        "Shadowrun Hong Kong",
        "Shadowrun Returns",
        "Star Trek Infinite",
        "Stellaris",
        "Stranded Alien Dawn",
        "Surviving Mars Relaunched",
        "Surviving the Aftermath",
        "Sword of the Stars Complete Collection",
        "Sword of the Stars II",
        "Teleglitch Die More Edition",
        "The Kings' Crusade",
        "The Lamplighters League",
        "Transport Fever 3",
        "Tyranny",
        "Vampire The Masquerade - Bloodlines 2",
        "Victoria 3",
        "Victoria I Complete",
        "Victoria II",
        "Warlock - Master of the Arcane",
        "Warlock 2 The Exiled",
    ];

    /// <summary>标题在类型初始化时归一化一次，免得每个 manifest 重算 81 次。</summary>
    private static readonly (string Key, string Title)[] TitledGames =
        Titles.Select(title => (NormalizeTitle(title), title)).ToArray();

    /// <summary>主程序可能落在这几处；空串代表安装根目录。</summary>
    private static readonly string[] ExeSearchSubDirs =
        ["", "bin", "binaries", "win64", Path.Combine("binaries", "win64")];

    /// <summary>安装器/卸载器文件名前缀，这些 exe 体积常常最大，会被体积兜底误选。</summary>
    private static readonly string[] HelperExePrefixes = ["unins", "setup", "vcredist", "dxsetup", "dotnet"];

    /// <summary>
    /// 按文件名片段排除。装过 Paradox 游戏的目录里常有 launcher-installer-windows*.exe，
    /// 体积远超游戏本体，只按体积兜底就会选中它。
    /// </summary>
    private static readonly string[] HelperExeFragments = ["installer", "crashhandler", "crashreport"];

    public List<LauncherApp> Detect()
    {
        var found = new List<LauncherApp>();
        // 同一个 exe 可能被精确表、标题表、多个库反复撞上，按路径去重
        var seenExePaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var library in SteamLibrary.Libraries())
        {
            // 精确表命中的 AppId：同一份 manifest 不再走名字匹配
            var preciseAppIds = new HashSet<int>();
            foreach (var game in KnownGames)
            {
                var installDir = SteamLibrary.FindInstallDir(library, game.AppId);
                if (installDir is null) continue;

                var exe = FindExecutable(installDir, game.ExecutableName);
                if (exe is null) continue;

                preciseAppIds.Add(game.AppId);
                if (!seenExePaths.Add(exe)) continue;

                found.Add(new LauncherApp { Name = game.Name, ExecutablePath = exe });
            }

            foreach (var manifest in SteamLibrary.Manifests(library))
            {
                if (preciseAppIds.Contains(manifest.AppId)) continue;

                var title = MatchTitle(manifest.Name) ?? MatchTitle(manifest.InstallDirName);
                if (title is null) continue;

                var exe = FindTitleExecutable(manifest.InstallDir, title);
                if (exe is null || !seenExePaths.Add(exe)) continue;

                // 展示名用 manifest 的写法（含冒号、副标题），读不到才退回标题
                found.Add(new LauncherApp
                {
                    Name = string.IsNullOrWhiteSpace(manifest.Name) ? title : manifest.Name,
                    ExecutablePath = exe,
                });
            }
        }

        return found;
    }

    /// <summary>主程序可能在安装根目录，也可能在 binaries / bin 子目录；按文件名大小写不敏感匹配。</summary>
    private static string? FindExecutable(string installDir, string executableName)
    {
        var searchDirs = new List<string> { installDir };
        foreach (var sub in new[] { "binaries", "bin" })
        {
            var dir = Path.Combine(installDir, sub);
            if (Directory.Exists(dir)) searchDirs.Add(dir);
        }

        foreach (var dir in searchDirs)
        {
            try
            {
                var hit = Directory
                    .EnumerateFiles(dir, "*.exe", SearchOption.TopDirectoryOnly)
                    .FirstOrDefault(file =>
                        Path.GetFileName(file).Equals(executableName, StringComparison.OrdinalIgnoreCase));
                if (hit is not null) return hit;
            }
            catch (IOException)
            {
                // 目录读不了就跳过，继续找下一处
            }
        }

        return null;
    }

    /// <summary>按归一化标题查表；命中返回标题原文，否则 null。</summary>
    private static string? MatchTitle(string value)
    {
        var key = NormalizeTitle(value);
        if (key.Length == 0) return null;

        foreach (var (candidateKey, title) in TitledGames)
        {
            if (candidateKey == key) return title;
        }

        return null;
    }

    /// <summary>归一化：转小写并去掉所有非字母数字字符，"Majesty 2"、"MAJESTY_2"、"Majesty2" 同键。</summary>
    private static string NormalizeTitle(string value) =>
        new(value.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant).ToArray());

    /// <summary>
    /// 按标题猜主程序。文件名与标题归一化后互相包含的优先（主程序通常就叫游戏名），
    /// 都不沾边时退回体积最大的 exe；安装器、崩溃上报器先排除，否则它们常常体积最大。
    /// </summary>
    private static string? FindTitleExecutable(string installDir, string title)
    {
        var titleKey = NormalizeTitle(title);
        string? nameHit = null;
        long nameHitSize = -1;
        string? largest = null;
        long largestSize = -1;

        foreach (var sub in ExeSearchSubDirs)
        {
            var dir = sub.Length == 0 ? installDir : Path.Combine(installDir, sub);
            if (!Directory.Exists(dir)) continue;

            string[] files;
            try
            {
                files = Directory.GetFiles(dir, "*.exe", SearchOption.TopDirectoryOnly);
            }
            catch (IOException)
            {
                continue;
            }
            catch (UnauthorizedAccessException)
            {
                continue;
            }

            foreach (var file in files)
            {
                var stem = Path.GetFileNameWithoutExtension(file);
                if (IsHelperExecutable(stem)) continue;

                var size = ReadFileSize(file);
                var fileKey = NormalizeTitle(stem);
                var matchesTitle = fileKey.Length > 0
                    && (fileKey.Contains(titleKey, StringComparison.Ordinal)
                        || titleKey.Contains(fileKey, StringComparison.Ordinal));

                if (matchesTitle && size > nameHitSize)
                {
                    nameHitSize = size;
                    nameHit = file;
                }

                if (size > largestSize)
                {
                    largestSize = size;
                    largest = file;
                }
            }
        }

        return nameHit ?? largest;
    }

    private static bool IsHelperExecutable(string fileNameWithoutExtension)
    {
        var key = NormalizeTitle(fileNameWithoutExtension);
        return HelperExePrefixes.Any(prefix => key.StartsWith(prefix, StringComparison.Ordinal))
            || HelperExeFragments.Any(fragment => key.Contains(fragment, StringComparison.Ordinal));
    }

    /// <summary>体积只用于排序；读不到按 0 处理，退化成按枚举顺序取第一个。</summary>
    private static long ReadFileSize(string path)
    {
        try
        {
            return new FileInfo(path).Length;
        }
        catch (IOException)
        {
            return 0;
        }
        catch (UnauthorizedAccessException)
        {
            return 0;
        }
    }
}
