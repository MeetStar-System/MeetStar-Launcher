namespace MeetStar_Launcher.Backend;

internal static class Program
{
    /// <summary>
    ///  The main entry point for the application.
    /// </summary>
    [STAThread]
    private static void Main()
    {
        // 最低系统要求：Windows 10 1809（build 17763）
        if (Environment.OSVersion.Version.Build < 17763)
        {
            MessageBox.Show(
                "MeetStar Launcher 需要 Windows 10（1809 及以上）或 Windows 11。",
                "系统不支持", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new Forms.MainForm());
    }
}
