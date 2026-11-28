using System.Text.RegularExpressions;
using MeetStar_Launcher.Backend.Models;
using Microsoft.Win32;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>Paradox Development Studio 作品的探测参数：Steam AppId、展示名、主程序文件名。</summary>
public record ParadoxGame(int AppId, string Name, string ExecutableName);

/// <summary>
/// 自动探测本机已安装的 P 社游戏。探测只返回候选，不入库——
/// 是否收录、如何改名仍由前端与用户决定。
/// 探测路径：注册表定位 Steam → libraryfolders.vdf 枚举库 → appmanifest 匹配 AppId
/// → 在安装目录（含 binaries/bin 子目录）里按文件名找主程序。
/// </summary>
public class ParadoxDetectionService
{
    /// <summary>PDS 正传作品清单（不含 DLC 与发行商作品）。EU5 的 exe 名按惯例先行假设，未装到就探测不到，无副作用。</summary>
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

    public List<LauncherApp> Detect()
    {
        var found = new List<LauncherApp>();
        foreach (var library in SteamLibraries())
        foreach (var game in KnownGames)
        {
            var installDir = FindInstallDir(library, game.AppId);
            if (installDir is null) continue;

            var exe = FindExecutable(installDir, game.ExecutableName);
            if (exe is null) continue;

            found.Add(new LauncherApp { Name = game.Name, ExecutablePath = exe });
        }

        return found;
    }

    /// <summary>注册表拿 Steam 主目录，再从 libraryfolders.vdf 补齐其余库；读不到时退回主目录本身。</summary>
    private static List<string> SteamLibraries()
    {
        var libraries = new List<string>();
        var steamPath = ReadSteamPath();
        if (steamPath is null) return libraries;

        libraries.Add(steamPath);

        var vdf = Path.Combine(steamPath, "steamapps", "libraryfolders.vdf");
        if (!File.Exists(vdf)) return libraries;

        try
        {
            var text = File.ReadAllText(vdf);
            foreach (Match match in Regex.Matches(text, @"""path""\s+""([^""]+)"""))
            {
                var path = match.Groups[1].Value.Replace(@"\\", @"\");
                if (Directory.Exists(path) && !libraries.Contains(path, StringComparer.OrdinalIgnoreCase))
                {
                    libraries.Add(path);
                }
            }
        }
        catch (IOException)
        {
            // libraryfolders.vdf 读不了（占用/权限）就只用主库，探测降级但不失败
        }

        return libraries;
    }

    private static string? ReadSteamPath()
    {
        var candidates = new (RegistryKey Root, string SubKey, string Value)[]
        {
            (Registry.CurrentUser, @"Software\Valve\Steam", "SteamPath"),
            (Registry.LocalMachine, @"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
        };

        foreach (var (root, subKey, value) in candidates)
        {
            try
            {
                if (root.GetValue(subKey, null, RegistryValueOptions.DoNotExpandEnvironmentNames)
                    is not string path || string.IsNullOrWhiteSpace(path))
                {
                    continue;
                }

                return path.Replace('/', Path.DirectorySeparatorChar);
            }
            catch (System.Security.SecurityException)
            {
                // 无权限读该键，试下一个候选
            }
        }

        return null;
    }

    private static string? FindInstallDir(string library, int appId)
    {
        var manifest = Path.Combine(library, "steamapps", $"appmanifest_{appId}.acf");
        if (!File.Exists(manifest)) return null;

        try
        {
            var text = File.ReadAllText(manifest);
            var match = Regex.Match(text, @"""installdir""\s+""([^""]+)""");
            if (!match.Success) return null;

            var dir = Path.Combine(library, "steamapps", "common", match.Groups[1].Value);
            return Directory.Exists(dir) ? dir : null;
        }
        catch (IOException)
        {
            return null;
        }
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
}
