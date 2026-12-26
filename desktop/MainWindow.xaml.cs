using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Win32;

namespace LogicForge;
public partial class MainWindow : Window
{
    readonly Process engine = new();
    bool busy, asking, loaded, locked, exiting;
    readonly System.Collections.Generic.HashSet<string> evidencePages = new();
    string lastQuery = "", directory = "", verified = "", lastState = "";
    TextBox? answer, trace;
    bool clarified, local, failed, replayed;
    void Mode()
    {
        bool build = Develop.IsChecked == true;
        bool find = Lookup.IsChecked == true;
        if (!busy && loaded && !locked && !failed && (build || Status.Text.StartsWith("开发目标") || Status.Text == "请先在工程概览中选择目标 PLC"))
            Status.Text = build ? (focusStation.Length == 0 ? "请先在工程概览中选择目标 PLC" : "开发目标  ·  " + focusStation + "  ·  先预览方案，批准后建立副本") : "已就绪";
        Model.Text = find ? "离线查询" : "MiMo V2.6 Pro";
        Placeholder.Text = build ? "先选站点，描述统计需求，如计算两种物料的合计与差值，保存到新 DB…" : find ? "输入变量、地址、块号或网络，如 良品率、%MD98、FC8 N2、GET/PUT" : "描述发生了什么、实际读数和期望结果…";
        Privacy.Text = build ? "云端规划 · 只读 Int M 区变量做加减 · 确认后在副本建块并追加 OB1 调用" : find ? "仅搜索当前本机快照，不会调用云端模型。" : "AI 会发送本站记忆与必要片段至云端 · 修改需审批 · 不连接现场 PLC";
        if (!busy && loaded && !locked) Send.Content = build ? "规划  ↑" : find ? "查询  ↑" : "发送  ↑";
    }
    Expander? detail;
    Window? approval;
    static string S(JsonElement e, string key) => e.TryGetProperty(key, out var v) ? v.ToString() : "";
    static Brush ColorOf(string hex) => (Brush)new BrushConverter().ConvertFromString(hex)!;
    public MainWindow()
    {
        InitializeComponent(); InitializeWorkspace(); DrawStations();
        Develop.Checked += (_, _) => Mode(); Develop.Unchecked += (_, _) => Mode();
        Lookup.Checked += (_, _) => Mode(); Lookup.Unchecked += (_, _) => Mode();
        Prompt.TextChanged += (_, _) => Placeholder.Visibility = Prompt.Text.Length > 0 ? Visibility.Collapsed : Visibility.Visible;
        Loaded += async (_, _) => { StartEngine(); await RefreshEnvironment(); };
        Closing += (_, e) =>
        {
            if (asking && MessageBox.Show(this, "退出会停止检索，可能中断新建程序。仅使用已核验的副本。是否退出？", "退出助手", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) { e.Cancel = true; return; }
            exiting = true;
            try { engine.StandardInput.Close(); } catch (InvalidOperationException) { }
        };
        Ready(false);
    }
    void StartEngine()
    {
        var script = Path.Combine(AppContext.BaseDirectory, "skill", "scripts", "desktop.cjs");
        engine.StartInfo = new ProcessStartInfo("node.exe")
        {
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = Encoding.UTF8,
            WorkingDirectory = AppContext.BaseDirectory,
            ArgumentList = { script }
        };
        engine.EnableRaisingEvents = true;
        engine.Exited += (_, _) => Dispatcher.BeginInvoke(() => { if (!exiting) { Ready(false); Send.IsEnabled = Select.IsEnabled = NewChat.IsEnabled = false; Notice("本地引擎已退出。请检查 Node.js 及软件目录，重新启动应用。", true); } });
        engine.OutputDataReceived += (_, args) =>
        {
            if (args.Data is not string line || exiting) return;
            Dispatcher.BeginInvoke(() =>
            {
                if (exiting) return;
                try { using var doc = JsonDocument.Parse(line); Receive(doc.RootElement); }
                catch (Exception ex) { Notice("无法显示引擎响应 · " + ex.Message, true); }
            });
        };
        try
        {
            engine.Start(); engine.BeginOutputReadLine();
            var args = Environment.GetCommandLineArgs();
            if (args.Length > 1) OpenProject(args[1], args.Length > 2 ? args[2] : null, args.Length > 3 ? args[3] : null);
        }
        catch (Exception ex) { Notice("无法启动 Node.js · " + ex.Message, true); Send.IsEnabled = Select.IsEnabled = false; }
    }
    void Post(object obj)
    {
        try { engine.StandardInput.WriteLine(JsonSerializer.Serialize(obj)); }
        catch (Exception ex) { Ready(false); Notice(ex.Message, true); }
    }
    void Pick(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog { Filter = "TIA Portal V21 (*.ap21)|*.ap21", Title = "选择已关闭的离线工程" };
        if (dialog.ShowDialog(this) == true) OpenProject(dialog.FileName);
    }
    void DropProject(object sender, DragEventArgs e)
    {
        if (!busy && e.Data.GetData(DataFormats.FileDrop) is string[] files && files.Length == 1 && Path.GetExtension(files[0]).Equals(".ap21", StringComparison.OrdinalIgnoreCase)) OpenProject(files[0]);
    }
    void OpenProject(string input, string? snapshot = null, string? demo = null, string? cachedId = null)
    {
        if (busy) return;
        if (loaded) Prompt.Clear();
        memory = default;
        Reset(); loaded = false; Stations.Children.Clear(); Project.Text = Path.GetFileNameWithoutExtension(input); Project.ToolTip = input;
        var label = cachedId != null ? "历史快照" : demo switch { "practice" => "故障练习", "baseline" => "正常对照", _ => "" };
        Title = "LogicForge·序匠  ·  v2.0.1" + (label == "" ? "" : "   /   " + label);
        LabelText.Text = label; LabelPanel.Visibility = label.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        devices = Array.Empty<Station>(); focusStation = ""; DrawStations(); BuildBadge.Visibility = Visibility.Collapsed; BuildDetail.Text = "";
        Totals.Text = "正在读取…"; Build.Text = ""; Status.ToolTip = null; Folder.IsEnabled = false; StationTitle.Text = "PLC 站点";
        Heading.Text = "正在核对工程"; Intro.Text = "仅在副本操作，正在读取工程数据。";
        SetBusy(false); Post(new { type = "open", input, snapshot, cachedId });
    }
    void Ready(bool available)
    {
        Compare.IsEnabled = !locked;
        Compare.Content = available ? "版本对比" : "最近快照";
        if (!available) Compare.ToolTip = "校验工程后重新打开本机历史快照，不重新编译";
        MemoryButton.IsEnabled = available;
        loaded = available; busy = asking = false; Select.IsEnabled = true;
        Browse.IsEnabled = true; Catalog.IsEnabled = Transfers.IsEnabled = ReadOnly.IsEnabled = Lookup.IsEnabled = Develop.IsEnabled = Repair.IsEnabled = NewChat.IsEnabled = loaded; Stations.IsEnabled = All.IsEnabled = FocusChip.IsEnabled = Presets.IsEnabled = true;
        Send.IsEnabled = !locked; Send.Content = locked ? "请新建会话" : loaded ? "发送  ↑" : "选择工程";
        SelectLabel.Text = loaded ? "切换工程" : "选择工程";
        Loading.Visibility = Visibility.Collapsed;
        Mode(); if (Status.Text.Length == 0) Status.Text = loaded ? "已就绪 · 仅发送提问后才会调用模型" : "等待选择工程";
    }
    void SetBusy(bool isAsk)
    {
        Compare.IsEnabled = MemoryButton.IsEnabled = false;
        busy = true; asking = isAsk;
        Catalog.IsEnabled = Transfers.IsEnabled = Browse.IsEnabled = Stations.IsEnabled = All.IsEnabled = FocusChip.IsEnabled = Presets.IsEnabled = Select.IsEnabled = NewChat.IsEnabled = ReadOnly.IsEnabled = Lookup.IsEnabled = Develop.IsEnabled = Repair.IsEnabled = false;
        Loading.Visibility = Visibility.Visible; Send.Content = isAsk ? "停止" : "处理中…"; Send.IsEnabled = isAsk;
        Status.Text = isAsk ? "正在分析…" : "正在准备…";
    }
    void Reset()
    {
        Feed.Children.Clear(); ShowView(false); SetStation("");
        Status.Text = ""; answer = trace = null; detail = null; ReadOnly.IsChecked = true;
        Output.Visibility = Visibility.Collapsed; verified = ""; locked = false; lastState = "";
    }
    void NewSession(object sender, RoutedEventArgs e)
    {
        Reset(); ShowView(true); Prompt.Clear(); SetBusy(false); Post(new { type = "new" }); Status.Text = "已暂停旧对话 · 工程备注保留 · 使用原始快照"; Prompt.Focus();
    }
    void Example(object sender, RoutedEventArgs e)
    {
        ReadOnly.IsChecked = true; Prompt.Text = ((Button)sender).Tag?.ToString() ?? ""; Prompt.CaretIndex = Prompt.Text.Length; Prompt.Focus();
    }
    void Keys(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && Keyboard.Modifiers == ModifierKeys.Control) { e.Handled = true; if (!busy && !locked) Submit(sender, e); }
    }
    void Submit(object sender, RoutedEventArgs e)
    {
        if (asking) { Post(new { type = "stop" }); Status.Text = "正在停止…"; Send.IsEnabled = false; return; }
        if (busy || locked) return;
        if (!loaded) { Pick(sender, e); return; }
        string text = Prompt.Text.Trim(); if (text.Length == 0) { Prompt.Focus(); return; }
        bool repair = Repair.IsChecked == true;
        string station = focusStation; lastQuery = text;
        bool develop = Develop.IsChecked == true;
        if (develop && station.Length == 0) { Status.Text = "请先在工程概览中选择目标 PLC"; return; }
        if (!develop && station.Length > 0 && Lookup.IsChecked != true && !text.StartsWith("请重点分析 " + station + "，")) text = "请重点分析 " + station + "，可核对相关站点。\n" + text;
        local = Lookup.IsChecked == true; failed = false; replayed = false; clarified = false; SetBusy(true); Prompt.Clear(); lastState = "";
        if (local)
        {
            Send.IsEnabled = false; Send.Content = "查询中…"; Status.Text = "正在本机检索…";
            Bubble("我  /  本机追踪", station.Length > 0 ? station + "   ·   " + text : text, "#EAF2FF");
            answer = Bubble("本机快照", "正在查找…", "#FFFFFF"); Post(new { type = "lookup", text, station }); return;
        }
        StartQuestion(text, station, repair, develop: develop);
    }
    void StartQuestion(string text, string station, bool repair, string? compareId = null, bool develop = false)
    {
        Bubble(develop ? "我  /  新建程序 · " + station : compareId != null ? "我  /  只读复核版本差异" : repair ? "我  /  允许修复副本" : "我  /  仅诊断", text, "#EAF2FF");
        evidencePages.Clear();
        trace = Body(""); detail = new Expander { Header = "查看工具调用", Content = trace, Foreground = ColorOf("#40617A"), FontSize = 13, Margin = new Thickness(4, 0, 4, 12) };
        Feed.Children.Add(detail); answer = Bubble("MiMoCode", "正在读取工程证据…", "#FFFFFF");
        Post(new { type = develop ? "develop" : "ask", text, repair, station, compareId });
    }
    TextBox Body(string value) => new() { Text = value, IsReadOnly = true, IsReadOnlyCaretVisible = true, BorderThickness = new Thickness(0), Background = Brushes.Transparent, TextWrapping = TextWrapping.Wrap, Padding = new Thickness(0), Foreground = ColorOf("#193349"), FontSize = 14, Margin = new Thickness(0, 6, 0, 0) };
    TextBox Bubble(string title, string value, string bg)
    {
        ShowView(true); BlankChat.Visibility = Presets.Visibility = Visibility.Collapsed;
        var body = Body(value); var box = new StackPanel();
        box.Children.Add(new TextBlock { Text = title, FontSize = 13, FontWeight = FontWeights.DemiBold, Foreground = ColorOf("#1958BA") }); box.Children.Add(body);
        Feed.Children.Add(new Border { Background = ColorOf(bg), Padding = new Thickness(18, 14, 18, 14), CornerRadius = new CornerRadius(11), Margin = new Thickness(0, 0, 0, 13), Child = box });
        Scroll.ScrollToEnd(); return body;
    }
    void Notice(string text, bool error = false)
    {
        Status.Text = error ? "请检查提示" : text;
        if (error) Bubble("提示", text, "#FFF1E2");
    }
    void Receive(JsonElement e)
    {
        string text = S(e, "text");
        switch (S(e, "type"))
        {
            case "memory": memory = e.Clone(); UpdateMemoryBadge(); break;
            case "memoryWarning": Bubble("记忆提示", text, "#FFF1E2"); break;
            case "recall":
                var recall = "已带入 " + S(e, "history") + " 轮摘要" + (S(e, "note") == "True" ? "  ·  工程备注" : "") + (S(e, "compact") == "True" ? "  ·  只读复算" : "");
                trace?.AppendText(recall + "\n");
                if (detail != null) detail.Header = recall;
                Status.Text = recall; break;
            case "usage":
                if (answer?.Parent is StackPanel turnPanel)
                {
                    var sources = string.Join("   ·   ", e.GetProperty("local").EnumerateArray().Select(n => n.ToString()));
                    if (sources.Length > 0) turnPanel.Children.Add(Section("本机取证  /  输入「深入排查」可继续查其他网络", sources, "#E7F5EF"));
                    turnPanel.Children.Add(Section("", Usage(e.GetProperty("stats")) + "    ·    带入 " + S(e, "history") + " 轮", "#F2F6FC"));
                }
                break;
            case "project":
                RenderProject(e); ShowIndex(e.GetProperty("index"));
                if (LabelText.Text == "历史快照") Build.Text = "采集时 · " + Build.Text;
                break;
            case "scopeAudit": ShowScopeAudit(e.GetProperty("audit"), S(e, "file")); break;
            case "comparison": ShowComparison(e.Clone()); break;
            case "recent": var recent = e.Clone(); Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.ContextIdle, () => ShowVersions(recent, true)); break;
            case "stage":
                if (S(e, "home") != "") { directory = S(e, "home"); Folder.IsEnabled = true; }
                if (asking && Develop.IsChecked == true) { trace?.AppendText(text + "\n"); if (detail != null) detail.Header = "开发过程"; }
                Status.Text = text; break;
            case "session": directory = S(e, "dir"); Status.Text = "已连接本机 MiMoCode · 等待模型响应…"; break;
            case "tool":
                string label = S(e, "name") switch { "overview" => "读取工程概览", "trace" => "追踪变量", "network" => "读取网络", "search" => "搜索程序", "plan" => "预览差异", "apply" => "请求审批", "status" => "核对执行状态", _ => "查询" };
                string value = string.Join("  ", new[] { label, S(e, "plc"), S(e, "id"), S(e, "n") == "" ? "" : "N" + S(e, "n"), S(e, "term") }.Where(v => v != ""));
                if (S(e, "state") == "needs_input") value = "读取额度已用完 · 未取回新内容";
                else if (S(e, "name") == "network")
                {
                    var page = S(e, "plc") + " " + S(e, "id") + " N" + S(e, "n");
                    if (S(e, "local") == "True") value = "本机补查  " + page;
                    else evidencePages.Add(page);
                }
                Status.Text = value; if (trace != null && detail != null) { trace.AppendText(value + "\n"); detail.Header = "工具记录   ·   " + value; }
                break;
            case "replay":
                replayed = true;
                if (detail != null) detail.Visibility = Visibility.Collapsed;
                if (answer?.Parent is StackPanel historyPanel && historyPanel.Children[0] is TextBlock header)
                    header.Text = "历史摘录  /  " + DateTimeOffset.Parse(S(e, "at")).ToLocalTime().ToString("MM-dd HH:mm") + "  ·  未调用模型";
                if (answer != null) answer.Text = S(e, "question") + "\n\n" + text + "\n\n仅回看历史，未复验。要重新分析，请在问题后加「深入排查」。";
                Scroll.ScrollToEnd();
                break;
            case "clarify":
                clarified = true;
                if (detail != null) detail.Visibility = Visibility.Collapsed;
                if (answer?.Parent is StackPanel panel && panel.Children[0] is TextBlock caption) caption.Text = "本机核对  /  等待补充";
                if (answer != null) answer.Text = text;
                var report = S(e, "report");
                var scope = focusStation;
                if (report.Length > 0 && answer?.Parent is StackPanel intake)
                    intake.Children.Add(LinkButton("带入最近一次报修数据，核对后再发送", () =>
                    {
                        if (busy || locked || scope != focusStation || Repair.IsChecked != true) { Status.Text = "请先选择原站点和修复副本模式"; return; }
                        if (!Prompt.Text.Contains(report)) Prompt.Text = (Prompt.Text.Trim() + "\n" + report).Trim();
                        Prompt.CaretIndex = Prompt.Text.Length; Prompt.Focus();
                    }));
                Scroll.ScrollToEnd(); Prompt.Focus(); break;
            case "answer":
                if (local && e.TryGetProperty("rows", out _)) { ShowReferences(e); break; }
                if (answer != null) { bool atEnd = Scroll.ScrollableHeight - Scroll.VerticalOffset < 55; answer.Text = text; if (atEnd) Scroll.ScrollToEnd(); }
                break;
            case "evidence": ShowEvidence(e); break;
            case "preview": Bubble("计划依据 · 尚未写入", S(e.GetProperty("proposal"), "reason"), "#FFF6DF"); break;
            case "approval": Approve(e); break;
            case "result":
                var p = e.GetProperty("progress"); string state = S(p, "state");
                if (state == lastState) break; lastState = state;
                if (state != "running" && approval != null) approval.Close();
                if (state == "verified")
                {
                    locked = true; verified = Path.GetDirectoryName(S(p, "projectFile"))!;
                    Output.Visibility = Visibility.Visible;
                    var c = p.GetProperty("reopened");
                    var outputFile = S(p, "projectFile");
                    var receipt = Bubble("目标块已回读  /  独立副本", "重开复编  ·  " + S(c, "errors") + " 错误   " + S(c, "warnings") + " 警告\n" + S(p, "projectFile") + "\n仅完成离线核验，未做仿真和实机验证。", "#DDF6EC");
                    if (receipt.Parent is StackPanel verifiedPanel)
                    {
                        var built = p.TryGetProperty("development", out _);
                        if (built) verifiedPanel.Children.Add(Section("程序结构  /  " + S(p, "plc"), string.Join("\n", p.GetProperty("verified").EnumerateArray().Select(x => S(x, "id") + "   " + S(x, "name"))) + "\n自动修复 " + S(p, "fixes") + " 次", "#F3F8FF"));
                        if (p.TryGetProperty("changes", out var approved)) verifiedPanel.Children.Add(Section("已批准的修改", ChangeList(approved), "#F3F8FF"));
                        verifiedPanel.Children.Add(Section("仍需验证", built ? "请验证数值边界、OB1 扫描时间和外部访问。其他站点需另行核验。" : "尚未核对其他站点。请检查触发顺序、清零与计算同周期执行的结果；涉及除法时还要验证分母为零的处理。", "#FFF5E3"));
                        verifiedPanel.Children.Add(LinkButton("复查全部 PLC 变更并打开副本", () =>
                        {
                            if (busy) { Status.Text = "请等待本轮结束后再切换"; return; }
                            if (!File.Exists(outputFile)) { Notice("验收副本已移动，请从工程选择器重新打开。", true); return; }
                            if (Prompt.Text.Length > 0 && MessageBox.Show(this, "切换副本将清空当前草稿，是否继续？", "切换工程", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
                            OpenProject(outputFile);
                        }));
                    }
                }
                else if (state == "declined") { locked = true; Notice("修改未获批准，未导入。", true); }
                else if (state == "retry") Notice("副本未通过核验，禁止使用尝试目录。\n" + S(p, "error"), true);
                break;
            case "timeout": failed = true; Notice(text, true); break;
            case "error": failed = true; if (answer?.Text == "MiMoCode 正在核对源码与报修读数…" || answer?.Text == "正在读取工程证据…" || answer?.Text == "正在查找…") answer.Text = "未获得结果"; if (approval != null) approval.Close(); Notice(text, true); if (!loaded) Totals.Text = "加载失败，请重新选择工程"; break;
            case "idle":
                if (asking && !local && !clarified && detail != null && evidencePages.Count > 0)
                {
                    var readout = string.Join("   ·   ", evidencePages);
                    detail.Header = "模型回读 " + evidencePages.Count + " 个网络    " + string.Join("   ·   ", evidencePages.Take(3)) + (evidencePages.Count > 3 ? "  …" : "");
                    detail.ToolTip = readout;
                    if (answer?.Parent is StackPanel log) log.Children.Add(Section("已回读的网络 · 离线证据不代表实际执行时序", readout, "#F3F6FB"));
                }
                if (asking && !failed) Status.Text = replayed ? "已回看历史 · 未调用云端模型" : local ? "检索完成 · 未调用云端模型" : clarified ? "等待补充 · 本轮未发给云端，也未请求写入" : locked ? "本轮已结束 · 新会话使用原始快照" : "本轮已结束，可继续补充信息";
                Ready(e.GetProperty("loaded").GetBoolean()); break;
        }
    }
    void Approve(JsonElement e)
    {
        var id = S(e, "id"); var token = S(e, "token"); lastState = "running";
        var dialog = new Window { Title = e.TryGetProperty("development", out _) ? "核对新块和 OB1 调用" : "核对离线副本修改", Owner = this, WindowStartupLocation = WindowStartupLocation.CenterOwner, Width = 670, Height = 460, MinWidth = 500, MinHeight = 350, Background = ColorOf("#F4F8FA"), FontFamily = FontFamily, FontSize = 14 };
        approval = dialog;
        var panel = new DockPanel { Margin = new Thickness(22) }; dialog.Content = panel;
        var title = new TextBlock { Text = S(e, "project") + "  /  " + S(e, "device") + "\n请逐项确认统计量不参与设备控制。批准后仅在独立副本执行。", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 16) };
        DockPanel.SetDock(title, Dock.Top); panel.Children.Add(title);
        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 15, 0, 0) };
        var no = new Button { Content = "拒绝", IsCancel = true, Margin = new Thickness(0, 0, 10, 0) };
        var yes = new Button { Content = "批准整组修改", Background = ColorOf("#1763ED"), Foreground = Brushes.White };
        yes.Click += (_, _) => dialog.DialogResult = true;
        actions.Children.Add(no); actions.Children.Add(yes); DockPanel.SetDock(actions, Dock.Bottom); panel.Children.Add(actions);
        var diff = Body(e.TryGetProperty("plan", out var plan) ? S(e, "diff") + "\n\n规划理由（模型建议）\n" + S(plan, "reason") : S(e, "diff").Replace("\n", "\n\n")); diff.VerticalScrollBarVisibility = ScrollBarVisibility.Auto; diff.Background = Brushes.White; diff.Padding = new Thickness(12);
        panel.Children.Add(diff);
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(115) };
        timer.Tick += (_, _) => dialog.Close(); timer.Start();
        no.Loaded += (_, _) => no.Focus();
        var allow = dialog.ShowDialog() == true; timer.Stop(); approval = null;
        if (!exiting && asking && !locked) Post(new { type = "decision", id, token, allow });
    }
    void ShowFolder(object s, RoutedEventArgs e) => Reveal(directory);
    void ShowResult(object s, RoutedEventArgs e) => Reveal(verified);
    void Reveal(string path)
    {
        if (Directory.Exists(path)) Process.Start(new ProcessStartInfo("explorer.exe") { UseShellExecute = false, ArgumentList = { path } });
        else Notice("本机目录已不存在。", true);
    }
}
