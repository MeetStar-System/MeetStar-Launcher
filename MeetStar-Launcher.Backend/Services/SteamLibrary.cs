using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>appmanifest 里探测与壁纸解析共用的字段；InstallDir 已解析成绝对目录。</summary>
public sealed record SteamManifest(int AppId, string Name, string InstallDirName, string InstallDir);

/// <summary>
/// Steam 安装位置、库列表与 appmanifest 的共享读取。
/// 游戏探测和库背景图都要先定位 Steam，再解析同一批 manifest，路径规则只留这一份。
/// </summary>
internal static class SteamLibrary
{
    /// <summary>注册表拿 Steam 主目录，再从 libraryfolders.vdf 补齐其余库；读不到时退回主目录本身。</summary>
    public static List<string> Libraries()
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
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // libraryfolders.vdf 读不了（占用/权限）就只用主库，调用方降级但不失败
        }

        return libraries;
    }

    public static string? ReadSteamPath()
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
                // 必须先 OpenSubKey：RegistryKey.GetValue 只认值名，把 @"Software\Valve\Steam"
                // 当值名传进去会永远读到 null（这正是 Steam 探测此前拿不到库的原因）
                using var key = root.OpenSubKey(subKey);
                if (key?.GetValue(value, null, RegistryValueOptions.DoNotExpandEnvironmentNames)
                    is not string path || string.IsNullOrWhiteSpace(path))
                {
                    continue;
                }

                return path.Replace('/', Path.DirectorySeparatorChar);
            }
            catch (Exception ex) when (ex is System.Security.SecurityException or IOException or UnauthorizedAccessException)
            {
                // 无权限或键被删，试下一个候选；注册表缺失不该让调用方整体失败
            }
        }

        return null;
    }

    /// <summary>
    /// 按可执行文件路径反查 Steam AppId。多库、多 manifest 命中时取最长的安装目录，
    /// 避免父目录（例如合集安装包）把子游戏认错。路径不在任何已安装游戏目录下时返回 0。
    /// </summary>
    public static int ResolveAppId(string executablePath)
    {
        string fullPath;
        try
        {
            fullPath = Path.GetFullPath(executablePath);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException
                                       or IOException or UnauthorizedAccessException)
        {
            return 0;
        }

        var bestAppId = 0;
        var bestLength = -1;

        foreach (var library in Libraries())
        {
            foreach (var manifest in Manifests(library))
            {
                string installRoot;
                try
                {
                    installRoot = Path.GetFullPath(manifest.InstallDir)
                        .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                        + Path.DirectorySeparatorChar;
                }
                catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException
                                               or IOException or UnauthorizedAccessException)
                {
                    continue;
                }

                if (installRoot.Length <= bestLength
                    || !fullPath.StartsWith(installRoot, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                bestLength = installRoot.Length;
                bestAppId = manifest.AppId;
            }
        }

        return bestAppId;
    }

    public static string? FindInstallDir(string library, int appId)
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
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }

    /// <summary>
    /// 枚举库里所有 appmanifest。单个清单读失败（占用、权限、损坏）只丢这一条，
    /// 整个库照常扫完——一个坏 manifest 不该让调用方整体失败。
    /// </summary>
    public static List<SteamManifest> Manifests(string library)
    {
        var manifests = new List<SteamManifest>();
        var steamApps = Path.Combine(library, "steamapps");

        string[] files;
        try
        {
            files = Directory.GetFiles(steamApps, "appmanifest_*.acf", SearchOption.TopDirectoryOnly);
        }
        catch (IOException)
        {
            return manifests;
        }
        catch (UnauthorizedAccessException)
        {
            return manifests;
        }

        foreach (var file in files)
        {
            var manifest = ReadManifest(steamApps, file);
            if (manifest is not null) manifests.Add(manifest);
        }

        return manifests;
    }

    private static SteamManifest? ReadManifest(string steamApps, string manifestPath)
    {
        try
        {
            var text = File.ReadAllText(manifestPath);
            var installDirName = Regex.Match(text, @"""installdir""\s+""([^""]+)""");
            if (!installDirName.Success) return null;

            var installDir = Path.Combine(steamApps, "common", installDirName.Groups[1].Value);
            if (!Directory.Exists(installDir)) return null;

            var appId = Regex.Match(text, @"""appid""\s+""(\d+)""");
            var name = Regex.Match(text, @"""name""\s+""([^""]*)""");

            return new SteamManifest(
                appId.Success && int.TryParse(appId.Groups[1].Value, out var id) ? id : 0,
                name.Success ? name.Groups[1].Value : string.Empty,
                installDirName.Groups[1].Value,
                installDir);
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }
}
