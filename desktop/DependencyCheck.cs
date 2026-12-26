using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Principal;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;

namespace LogicForge;

public partial class MainWindow
{
    record Dependency(string Name, bool? Ready, string Detail);
    Dependency[] checks = Array.Empty<Dependency>();

    static Dependency[] InspectLocal()
    {
        var rows = new List<Dependency>();
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var config = Path.Combine(home, ".config", "mimocode");
        string? Exe(string name) => (Environment.GetEnvironmentVariable("PATH") ?? "")
            .Split(Path.PathSeparator).Select(p => p.Trim().Trim('"')).Where(Path.IsPathFullyQualified)
            .Select(p => Path.Combine(p, name)).FirstOrDefault(File.Exists);
        rows.Add(new(".NET 桌面运行时", true, Environment.Version.ToString()));
        var node = Exe("node.exe");
        var info = node == null ? null : FileVersionInfo.GetVersionInfo(node);
        rows.Add(info?.FileMajorPart >= 22 ? new("Node.js", true, info.ProductVersion ?? "22+")
            : new("Node.js", false, "请安装 Node.js 22 或以上并加入 PATH，随后重启软件。"));
        var mimo = Exe("mimo.exe") != null;
        rows.Add(new("MiMoCode", mimo, mimo ? "已找到 mimo.exe" : "请安装 MiMoCode 并将 mimo.exe 加入 PATH。"));
        var skill = File.Exists(Path.Combine(config, "skills", "tiaxmz-tgdwjp", "SKILL.md"));
        rows.Add(new("全局 Skill", skill, skill ? "已找到 SKILL.md" : "请按手册安装完整的 tiaxmz-tgdwjp 文件夹。"));

        // Check configuration only. Starting the configured executable is a separate user action.
        string? location = null;
        bool server = false;
        try
        {
            using var json = JsonDocument.Parse(File.ReadAllText(Path.Combine(config, "mimocode.jsonc")),
                new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
            var command = json.RootElement.GetProperty("mcp").GetProperty("tia-portal").GetProperty("command")
                .EnumerateArray().Select(x => x.GetString() ?? "").ToArray();
            string? Arg(string key)
            {
                var i = Array.IndexOf(command, key);
                return i >= 0 && i + 1 < command.Length ? command[i + 1] : null;
            }
            server = command.Length > 0 && Path.IsPathFullyQualified(command[0]) &&
                string.Equals(Path.GetFileName(command[0]), "TiaMcpServer.exe", StringComparison.OrdinalIgnoreCase) && File.Exists(command[0]);
            if (Arg("--tia-major-version") is null or "21") location = Arg("--tia-portal-location");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException) { }
        rows.Add(new("博图 MCP 配置", server, server ? "已找到 TiaMcpServer.exe，连接需单独测试。" : "请检查 mimocode.jsonc 的 mcp.tia-portal.command 和可执行文件路径。"));
        bool installed = location != null && Path.IsPathFullyQualified(location) &&
            File.Exists(Path.Combine(location, "Bin", "Siemens.Automation.Portal.exe")) &&
            File.Exists(Path.Combine(location, "PublicAPI", "V21", "net48", "Siemens.Engineering.Base.dll"));
        rows.Add(new("TIA Portal V21", installed, installed ? "已找到博图和 V21 Openness API。" : "核对 --tia-portal-location、版本和 Openness 安装，或运行 MCP 测试。"));
        using var identity = WindowsIdentity.GetCurrent();
        var group = new WindowsPrincipal(identity).IsInRole(Environment.MachineName + @"\Siemens TIA Openness");
        rows.Add(new("Openness 用户组", group, group ? "当前用户令牌含本机用户组，工程权限仍需另行核实。" : "请联系管理员检查 Siemens TIA Openness 组，变更后重新登录 Windows。"));
        rows.Add(new("模型与额度", null, "本机检测不调用模型。请在 MiMoCode 核对登录、模型权限和余额。"));
        return rows.ToArray();
    }

    async Task RefreshEnvironment()
    {
        Health.IsEnabled = false;
        try { checks = await Task.Run(InspectLocal); }
        catch (Exception) { checks = new[] { new Dependency("环境检测", false, "未完成检查，请按手册核对本机环境并重新检测。") }; }
        var missing = checks.Count(x => x.Ready == false);
        Health.Content = missing > 0 ? $"环境检测 · {missing} 项待查" : "环境检测";
        Health.IsEnabled = true;
    }

    void ShowEnvironment(object sender, RoutedEventArgs e)
    {
        var dialog = new Window
        {
            Owner = this,
            Title = "LogicForge·序匠  /  环境检测",
            Width = 660,
            Height = 642,
            MinWidth = 480,
            MinHeight = 360,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            FontFamily = FontFamily,
            Background = ColorOf("#F0F4F8")
        };
        var panel = new DockPanel { Margin = new Thickness(20) };
        var footer = new StackPanel();
        var result = Body("本机检测不消耗模型额度。仅在信任本机配置时测试 MCP，测试会启动所配置的程序，不打开工程。");
        var actions = new StackPanel { Orientation = Orientation.Horizontal };
        var probe = new Button { Content = "测试 MCP 连接", Margin = new Thickness(0, 8, 10, 0) };
        var again = new Button { Content = "重新检测", Margin = new Thickness(0, 8, 10, 0) };
        var done = new Button { Content = "关闭", IsCancel = true, Margin = new Thickness(0, 8, 0, 0) };
        foreach (var button in new[] { probe, again, done })
        {
            button.Style = (Style)FindResource(typeof(Button));
            button.Background = button == probe ? ColorOf("#1763ED") : System.Windows.Media.Brushes.White;
            if (button == probe) button.Foreground = System.Windows.Media.Brushes.White;
        }
        actions.Children.Add(probe); actions.Children.Add(again); actions.Children.Add(done);
        footer.Children.Add(result); footer.Children.Add(actions); DockPanel.SetDock(footer, Dock.Bottom); panel.Children.Add(footer);
        var rows = new StackPanel();
        panel.Children.Add(new ScrollViewer { Content = rows, VerticalScrollBarVisibility = ScrollBarVisibility.Auto });
        dialog.Content = panel;
        void Draw()
        {
            rows.Children.Clear();
            foreach (var row in checks)
                rows.Children.Add(Section(row.Name + "    ·    " + (row.Ready switch { true => "已检测", false => "待检查", null => "未验证" }),
                    row.Detail, row.Ready switch { true => "#E7F5EF", false => "#FFF1E2", null => "#FFFFFF" }));
            probe.IsEnabled = !busy && checks.Any(c => c.Name == "博图 MCP 配置" && c.Ready == true)
                && checks.Any(c => c.Name == "Node.js" && c.Ready == true);
            again.IsEnabled = true;
        }
        using var timeout = new CancellationTokenSource();
        dialog.Closed += (_, _) => timeout.Cancel();
        again.Click += async (_, _) => { again.IsEnabled = probe.IsEnabled = false; await RefreshEnvironment(); result.Text = "本机环境已重新检测，MCP 连接需单独测试。"; Draw(); };
        probe.Click += async (_, _) =>
        {
            again.IsEnabled = probe.IsEnabled = false;
            result.Text = "正在验证 MCP 握手和 V21 环境…";
            using var process = new Process
            {
                StartInfo = new ProcessStartInfo("node.exe")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    ArgumentList = { Path.Combine(AppContext.BaseDirectory, "skill", "scripts", "review-engine.cjs"), "--check" }
                }
            };
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(timeout.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(35));
            try
            {
                process.Start();
                await process.WaitForExitAsync(deadline.Token);
                result.Text = process.ExitCode == 0 ? "MCP 握手成功，已确认 V21。未打开工程或调用模型。" : "MCP 测试失败，请核对安装路径、版本和启动配置。";
            }
            catch (Exception)
            {
                try { if (!process.HasExited) process.Kill(true); } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { }
                result.Text = "连接中断或超时，请检查 MCP 和 Node.js。";
            }
            Draw();
        };

        if (!exiting) dialog.ShowDialog();
    }
}
