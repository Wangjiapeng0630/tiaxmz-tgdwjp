using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Text.Json;
using System.Linq;

namespace LogicForge;

public partial class MainWindow
{
    string focusStation = "";

    record Station(string Name, string Device, int Blocks, int Tags, int? Errors, int? Warnings);
    Station[] devices = Array.Empty<Station>();
    void InitializeWorkspace()
    {
        StateChanged += (_, _) =>
        {
            bool full = WindowState == WindowState.Maximized;
            Zoom.Content = full ? "\uE923" : "\uE922";
            Shell.Margin = new Thickness(full ? SystemParameters.WindowResizeBorderThickness.Left + 4 : 0);
        };
        List.Checked += (_, _) => DrawStations();
        Devices.Checked += (_, _) => DrawStations();
        Prompt.GotKeyboardFocus += (_, _) => Composer.BorderBrush = ColorOf("#4684EF");
        Prompt.LostKeyboardFocus += (_, _) => Composer.BorderBrush = ColorOf("#BDCCE0");
        Rack.SizeChanged += (_, _) => SizeStations();
        BuildBadge.Visibility = Visibility.Collapsed;
        ShowView(false);
    }
    void Minimize(object sender, RoutedEventArgs e) => SystemCommands.MinimizeWindow(this);
    void Maximize(object sender, RoutedEventArgs e)
    {
        if (WindowState == WindowState.Maximized) SystemCommands.RestoreWindow(this);
        else SystemCommands.MaximizeWindow(this);
    }
    void Quit(object sender, RoutedEventArgs e) => Close();
    void Overview(object sender, RoutedEventArgs e) => ShowView(false);
    void Chat(object sender, RoutedEventArgs e) => ShowView(true);
    void ShowView(bool conversation)
    {

        Thread.Visibility = conversation ? Visibility.Visible : Visibility.Collapsed;
        Welcome.Visibility = conversation ? Visibility.Collapsed : Visibility.Visible;
        BlankChat.Visibility = Feed.Children.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        Presets.Visibility = conversation && Feed.Children.Count > 0 ? Visibility.Collapsed : Visibility.Visible;
        foreach (var tab in new[] { OverviewTab, ChatTab })
        {
            bool active = (tab == ChatTab) == conversation;
            tab.Foreground = active ? (Brush)FindResource("Blue") : ColorOf("#516175");
            tab.BorderBrush = active ? tab.Foreground : Brushes.Transparent;
            tab.FontWeight = active ? FontWeights.DemiBold : FontWeights.Normal;
        }
    }
    void ClearFocus(object sender, RoutedEventArgs e) => SetStation("");
    void SetStation(string name)
    {
        focusStation = name;
        UpdateMemoryBadge();
        FocusChip.Visibility = name.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        FocusChip.Content = new TextBlock { Text = name + "    ×" };
        All.Content = name.Length > 0 ? "返回全部站点" : "全部站点";
        All.IsEnabled = name.Length > 0;
        All.Visibility = name.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        var chosen = devices.FirstOrDefault(s => s.Name == name);
        StationDetail.Text = chosen != null ? $"{name}    /    {chosen.Device}    ·    {chosen.Blocks} 个程序块    ·    {chosen.Tags} 个变量"
            : devices.Length > 0 ? "点击 PLC 可设为重点站点，再次点击取消选择" : "仅分析离线工程副本";
        foreach (Button b in Stations.Children)
        {
            bool active = b.Tag as string == name;
            b.Foreground = active ? ColorOf("#1159CA") : ColorOf("#16293E");
            b.Background = active ? ColorOf("#E8F2FF") : Brushes.Transparent;
            b.BorderBrush = active ? ColorOf("#518FF5") : Brushes.Transparent;
        }
        Mode();
    }
    void SizeStations()
    {
        if (devices.Length == 0) return;
        if (List.IsChecked == true) { foreach (Button row in Stations.Children) row.Height = Math.Clamp(Math.Floor((Rack.ActualHeight - 6) / devices.Length) - 2, 32, 44); return; }
        int cols = Math.Min(8, Math.Max(1, (int)(Rack.ActualWidth / 139)));
        Stations.Columns = Math.Min(devices.Length, cols);
        var h = Math.Max(132, Math.Min(260, Rack.ActualHeight - 10));
        foreach (Button b in Stations.Children)
        {
            b.Height = h;
            if (b.Content is StackPanel stack && stack.Children[0] is ControllerDrawing drawing)
                drawing.Height = Math.Max(65, Math.Min(Math.Min(132, h - 65), Rack.ActualWidth / Stations.Columns * .66));
        }
    }
    static TextBlock Caption(string text, double size, string? tone = null, bool strong = false)
    {
        var label = new TextBlock
        {
            Text = text,
            FontSize = size,
            TextTrimming = TextTrimming.CharacterEllipsis,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            FontWeight = strong ? FontWeights.DemiBold : FontWeights.Normal
        };
        if (tone != null) label.Foreground = ColorOf(tone);
        return label;
    }
    void DrawStations()
    {
        Stations.Children.Clear();
        bool list = List.IsChecked == true;
        Empty.Visibility = devices.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        Rack.Visibility = devices.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        Texture.Visibility = list ? Visibility.Collapsed : Visibility.Visible;
        DiagramNote.Text = list ? "数据来自离线快照" : "设备示意 · 不代表实际接线";
        Stations.Columns = list ? 1 : Math.Max(1, devices.Length);
        foreach (var s in devices)
        {
            var b = new Button { Style = (Style)FindResource("Station"), Tag = s.Name, ToolTip = $"{s.Device}\n{s.Blocks} 个程序块  ·  {s.Tags} 个变量\n" + CompileText(s) };
            System.Windows.Automation.AutomationProperties.SetName(b, s.Name);
            b.Click += (_, _) => SetStation(focusStation == s.Name ? "" : s.Name);
            string? tone = s.Errors == null || s.Warnings == null ? "#758398" : s.Errors > 0 ? "#C33939" : s.Warnings > 0 ? "#C37B16" : "#0E9975";
            if (list)
            {
                var grid = new Grid { Margin = new Thickness(8, 0, 8, 0) };
                foreach (var width in new[] { 1, 2, 1, 1, 2 }) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(width, GridUnitType.Star) });
                var fields = new[] { s.Name, s.Device, s.Blocks + " 个块", s.Tags + " 个变量", CompileText(s) };
                for (int i = 0; i < fields.Length; i++)
                {
                    var label = Caption(fields[i], 14, i == 4 ? tone : null, i == 0); Grid.SetColumn(label, i); grid.Children.Add(label);
                }
                b.Content = grid; b.Height = 40;
            }
            else
            {
                var stack = new StackPanel();
                stack.Children.Add(new ControllerDrawing { Height = 104, MaxWidth = 167, Margin = new Thickness(6, 0, 6, 6) });
                var title = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
                title.Children.Add(new System.Windows.Shapes.Ellipse { Width = 7, Height = 7, Fill = ColorOf(tone), Margin = new Thickness(0, 3, 7, 0), ToolTip = CompileText(s) });
                var name = Caption(s.Name, 17, null, true); name.FontFamily = new FontFamily("Segoe UI Semibold, Microsoft YaHei UI"); name.MaxWidth = 112;
                title.Children.Add(name); stack.Children.Add(title);
                var meta = Caption($"{s.Blocks} 块   ·   {s.Tags} 变量", 12, "#576A80"); meta.Margin = new Thickness(0, 5, 0, 0); stack.Children.Add(meta);
                b.Content = stack;
            }
            Stations.Children.Add(b);
        }
        SetStation(focusStation); SizeStations();
    }
    static string CompileText(Station s) => s.Errors == null || s.Warnings == null ? "编译结果未知" : $"离线编译   {s.Errors} 错误   {s.Warnings} 警告";
    void Inspect(object sender, RoutedEventArgs e)
    {
        if (sender is Button button && button.Tag is string query) InspectLocal(focusStation, query);
    }
    void InspectLocal(string station, string query)
    {
        if (busy || !loaded || locked) return;
        SetStation(station);
        var draft = Prompt.Text;
        Lookup.IsChecked = true;
        Prompt.Text = query;
        Submit(Send, new RoutedEventArgs());
        Prompt.Text = draft; Prompt.CaretIndex = draft.Length;
    }
    void FillQuestion(string station, string query)
    {
        if (busy || locked) return;
        SetStation(station);
        ReadOnly.IsChecked = true;
        string topic = station.Length > 0 ? station + " " + query : query;
        var draft = "请核对「" + topic + "」的调用路径、主要读写和上游来源，列出证据和仍需确认的地方。";
        if (Prompt.Text.Length > 0) draft = Prompt.Text.TrimEnd() + "\n" + draft;
        Prompt.Text = draft; Prompt.CaretIndex = draft.Length; Prompt.Focus();
    }
    TextBox Section(string label, string text, string color)
    {
        var row = Body(text);
        row.Background = ColorOf(color);
        row.Padding = new Thickness(12, 9, 12, 9);
        row.FontSize = 13;
        row.Text = label.Length == 0 ? text : label + "\n" + text;
        return row;
    }
    Button LinkButton(string name, Action click)
    {
        var button = new Button { Content = name, Style = (Style)FindResource("Chip"), Foreground = ColorOf("#175BCA"), Margin = new Thickness(0, 4, 7, 4) };
        button.Click += (_, _) => click();
        return button;
    }
    void ShowEvidence(JsonElement e)
    {
        if (trace == null || detail == null) return;
        var notes = e.GetProperty("notes").EnumerateArray().Select(n => n.ToString()).ToArray();
        var summary = S(e, "summary");
        trace.AppendText("本机初查 · 仅供核对\n" + summary + "\n\n");
        detail.Header = "查看本机运算和调用路径";
        if (answer?.Parent is StackPanel panel)
        {
            if (notes.Length > 0) panel.Children.Insert(1, Section("本机初查 · 待核对", string.Join("\n", notes), "#FFF6E3"));
            if (answer.Text == "正在读取工程证据…") answer.Text = "MiMoCode 正在核对源码与报修读数…";
        }
    }
    void ShowReferences(JsonElement e)
    {
        if (answer?.Parent is not StackPanel panel) return;
        var title = (TextBlock)panel.Children[0];
        var originalStation = focusStation;
        var originalQuery = lastQuery;
        title.Text = "本机查询    /    " + S(e, "text");
        answer.Visibility = Visibility.Collapsed;
        var notes = e.GetProperty("notes").EnumerateArray().Select(n => n.ToString()).ToArray();
        if (notes.Length > 0) panel.Children.Add(Section("待核对 · 静态线索", string.Join("\n", notes), "#FFF6E3"));
        var edges = e.GetProperty("edges").EnumerateArray().Select(x =>
            (S(x, "depth") == "0" ? "直接写入" : "上游 " + S(x, "depth")) + "    " + S(x, "line") + (S(x, "route").Length == 0 ? "" : "    ·    " + S(x, "route"))).ToArray();
        if (edges.Length > 0) panel.Children.Add(Section("运算与调用路径", string.Join("\n", edges), "#EDF5FF"));
        var links = new WrapPanel { Margin = new Thickness(0, 7, 0, 0) };
        links.Children.Add(LinkButton("带入 AI 诊断 ↗", () => FillQuestion(originalStation, originalQuery)));
        foreach (var a in e.GetProperty("actions").EnumerateArray())
        {
            string plc = S(a, "plc"), q = S(a, "text");
            var go = LinkButton(plc + "  ·  " + q, () => InspectLocal(plc, q));
            go.ToolTip = "本机继续追踪 " + q;
            links.Children.Add(go);
        }
        panel.Children.Add(links);
        var records = e.GetProperty("rows").EnumerateArray().Select(x => x.ToString()).ToArray();
        var items = e.GetProperty("items").EnumerateArray().ToArray();
        if (items.Length > 0 && items.Length == records.Length)
        {
            foreach (var group in items.Select((item, i) => (plc: S(item, "plc"), query: S(item, "query"), text: records[i])).GroupBy(r => r.plc))
            {
                var list = new StackPanel();
                foreach (var row in group)
                {
                    var go = LinkButton(row.text, () => InspectLocal(row.plc, row.query));
                    go.Margin = new Thickness(0, 2, 0, 2); go.HorizontalContentAlignment = HorizontalAlignment.Left; go.ToolTip = "打开 " + row.plc + " " + row.query;
                    list.Children.Add(go);
                }
                panel.Children.Add(new Expander { Header = group.Key + "   /   " + group.Count() + " 条记录", IsExpanded = originalStation.Length > 0 || items.Length <= 18, Content = list, Margin = new Thickness(0, 8, 0, 0) });
            }
        }
        else if (records.Length > 0)
        {
            var rows = Section("", string.Join("\n", records), "#F7F9FC");
            if (records.Length <= 6 || edges.Length == 0) panel.Children.Add(rows);
            else panel.Children.Add(new Expander { Header = "展开引用清单（" + records.Length + "）", Content = rows, Margin = new Thickness(0, 8, 0, 0) });
        }
        var note = Body(S(e, "limits")); note.Foreground = ColorOf("#64748B"); note.FontSize = 12; note.Margin = new Thickness(0, 10, 0, 4); panel.Children.Add(note);
        foreach (var c in e.GetProperty("cards").EnumerateArray())
        {
            var path = S(c, "where") + "  ·  " + S(c, "title") + "   /   " + S(c, "role") + "    " + S(c, "route");
            var source = Body(S(c, "source")); source.FontFamily = new FontFamily("Cascadia Mono, Consolas, Microsoft YaHei UI");
            source.Background = ColorOf("#F1F5FA"); source.Padding = new Thickness(14); source.FontSize = 13;
            var toggle = new Button { Content = "＋    " + path, Background = ColorOf("#F1F5FA"), Margin = new Thickness(0, 7, 0, 0), HorizontalContentAlignment = HorizontalAlignment.Left, ToolTip = path };
            source.Visibility = Visibility.Collapsed;
            toggle.Click += (_, _) => { bool show = source.Visibility != Visibility.Visible; source.Visibility = show ? Visibility.Visible : Visibility.Collapsed; toggle.Content = (show ? "－    " : "＋    ") + path; };
            panel.Children.Add(toggle); panel.Children.Add(source);
        }
        Dispatcher.BeginInvoke(() => { if (title.IsVisible) Scroll.ScrollToVerticalOffset(Math.Max(0, title.TranslatePoint(new Point(), Feed).Y - 20)); });
    }

    void RenderProject(JsonElement e)
    {
        int? Num(JsonElement p, string key) => int.TryParse(S(p, key), out var n) ? n : null;
        devices = e.GetProperty("plcs").EnumerateArray().Select(p => new Station(S(p, "name"), S(p, "device"), Num(p, "blocks") ?? 0, Num(p, "tags") ?? 0, Num(p, "errors"), Num(p, "warnings"))).ToArray();
        int errors = devices.Sum(s => s.Errors ?? 0), warnings = devices.Sum(s => s.Warnings ?? 0);
        bool unknown = devices.Length == 0 || devices.Any(s => s.Errors == null || s.Warnings == null);
        bool good = !unknown && errors == 0;
        BuildBadge.Visibility = Visibility.Visible;
        BuildBadge.Background = ColorOf(good ? "#DDF4EC" : "#FFF0D7");
        StateDot.Fill = Build.Foreground = ColorOf(good ? "#087855" : "#996318");
        Build.Text = errors > 0 ? "离线编译有错误" : unknown ? "编译结果不完整" : "离线编译通过";
        BuildDetail.Text = unknown ? "部分站点未核验" : $"{errors} 个错误     {warnings} 个警告";
        StationTitle.Text = "PLC 站点";
        Intro.Text = $"共 {devices.Length} 台";
        Totals.Text = $"TIA Portal V21     /     {devices.Length} 台 PLC     /     {devices.Sum(s => s.Blocks)} 个程序块     /     {devices.Sum(s => s.Tags)} 个变量";
        Heading.Text = "没有可用的 PLC 站点";
        var gaps = e.GetProperty("gaps").EnumerateArray().Select(g => g.ToString()).ToArray();
        Build.ToolTip = string.Join("\n", gaps);
        Status.Text = gaps.Length == 0 ? "已加载离线快照" : "已加载离线快照  ·  " + gaps.Length + " 项覆盖提示，悬停查看";
        Status.ToolTip = Build.ToolTip;
        DrawStations();
    }
}
