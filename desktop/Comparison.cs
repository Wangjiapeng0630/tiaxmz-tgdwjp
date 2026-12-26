using System;
using System.Linq;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;

namespace LogicForge;
public partial class MainWindow
{
    JsonElement activeIndex;
    void ShowIndex(JsonElement e)
    {
        activeIndex = e.Clone();
        var stats = $"工程索引   ·   {S(e, "total")} 块   /   复用 {S(e, "reused")}   /   新解析 {S(e, "built")}";
        Status.Text = stats + "   ·   " + Status.Text;
        Compare.ToolTip = stats + "\n选择历史快照，与当前版本进行本机对照";
    }
    Window CompareWindow(string title, int height) => new Window
    {
        Owner = this,
        Title = title,
        WindowStartupLocation = WindowStartupLocation.CenterOwner,
        Width = 760,
        Height = height,
        MinWidth = 620,
        MinHeight = 390,
        Background = ColorOf("#F3F7FB"),
        FontFamily = FontFamily,
        FontSize = 14
    };
    void PickBaseline(object sender, RoutedEventArgs e)
    {
        if (busy || locked) return;
        if (!loaded) { Post(new { type = "recent" }); return; }
        ShowVersions(activeIndex, false);
    }
    void ShowVersions(JsonElement index, bool recent)
    {
        if (busy || locked || exiting) return;
        var station = focusStation;
        var versions = index.GetProperty("history").EnumerateArray().ToArray();
        var win = CompareWindow(recent ? "最近快照" : "版本对比  /  " + ScopeName(station), 480);
        var root = new DockPanel { Margin = new Thickness(22) };
        win.Content = root;
        var header = recent ? Section("从已提取的快照恢复工程", "重新核对原工程和已导出的程序块，不重新编译。需要最新编译结果时请使用“打开工程”。", "#E6EFFD") : Section($"当前版本    {Project.Text}    ·    {S(activeIndex, "version")}    /    {ScopeName(station)}",
           "选择对照版本，查看它到当前工程的变化。按站名和块号匹配，请核对路径与指纹。", "#E6EFFD");
        DockPanel.SetDock(header, Dock.Top);
        root.Children.Add(header);
        var list = new ListBox { Margin = new Thickness(0, 12, 0, 12), Padding = new Thickness(5), BorderBrush = ColorOf("#D4E1F1"), HorizontalContentAlignment = HorizontalAlignment.Stretch };
        foreach (var item in versions)
        {
            var date = DateTimeOffset.TryParse(S(item, "created"), out var stamp) ? "采集 " + stamp.ToLocalTime().ToString("yyyy-MM-dd HH:mm") : "采集时间未知";
            var row = new StackPanel { Margin = new Thickness(8) };
            row.Children.Add(new TextBlock { Text = date + "     ·     " + S(item, "version"), FontWeight = FontWeights.SemiBold, Foreground = ColorOf("#1958BA") });
            row.Children.Add(new TextBlock { Text = S(item, "input"), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 5, 0, 0) });
            list.Items.Add(row);
        }
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
        var restore = LinkButton("打开历史快照", () =>
        {
            if (list.SelectedIndex < 0) return;
            if (Prompt.Text.Length > 0 && MessageBox.Show(win, "切换工程将清空草稿，是否继续？", "切换工程", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            var item = versions[list.SelectedIndex];
            win.Close(); Prompt.Clear();
            OpenProject(S(item, "input"), cachedId: S(item, "id"));
        });
        var compare = LinkButton("在本机对比", () =>
        {
            if (list.SelectedIndex < 0) return;
            var id = S(versions[list.SelectedIndex], "id");
            win.Close();
            SetBusy(false); Status.Text = "正在校验两个快照并对比程序…";
            Post(new { type = "compare", id, station });
        });
        compare.IsEnabled = restore.IsEnabled = false;
        list.SelectionChanged += (_, _) => compare.IsEnabled = restore.IsEnabled = list.SelectedIndex >= 0;
        if (!recent) buttons.Children.Add(compare);
        buttons.Children.Add(restore);
        buttons.Children.Add(LinkButton("取消", win.Close));
        DockPanel.SetDock(buttons, Dock.Bottom);
        root.Children.Add(buttons);
        if (versions.Length > 0) root.Children.Add(list);
        else root.Children.Add(Body("还没有其他可用的本机快照。请先通过“打开工程”提取一个工程，再切换到要检查的版本。"));
        win.ShowDialog();
    }
    static string Delta(JsonElement row) => S(row, "where") + "   /   " + S(row, "what");
    static string Values(JsonElement row) => "对照    " + S(row, "from") + "\n当前    " + S(row, "to");
    void ShowComparison(JsonElement e)
    {
        string station = S(e, "station");
        var summary = $"{ScopeName(station)}   ·   对照 {S(e, "before")}   →   当前 {S(e, "after")}";
        var title = Bubble("版本对比   /   " + summary,
            $"变化 {S(e, "changed")} 块     网络差异 {S(e, "networks")} 处     相同 {S(e, "same")} 块     缺少源码 {S(e, "missing")} 块", "#FFFFFF");
        var panel = (StackPanel)title.Parent;
        var rows = e.GetProperty("rows").EnumerateArray().ToArray();
        var issue = S(e, "issue");
        if (issue.Length == 0) panel.Children.Add(LinkButton("预览并交给 AI 复核  ↗", () => ReviewChanges(e, summary)));
        else panel.Children.Add(Section("", issue, "#FFF5E3"));
        foreach (var r in rows)
        {
            var q = S(r, "query");
            var line = new StackPanel { Orientation = Orientation.Horizontal };
            line.Children.Add(new TextBlock { Text = Delta(r), FontWeight = FontWeights.DemiBold, Foreground = ColorOf("#203A55"), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 6, 12, 6) });
            if (q.Length > 0) line.Children.Add(LinkButton(S(r, "what").Contains("变量") ? "追踪当前变量" : "查看当前源码", () => InspectLocal(S(r, "plc"), q)));
            panel.Children.Add(line);
            if (S(r, "from") != "" || S(r, "to") != "")
            {
                var pair = new Grid();
                pair.ColumnDefinitions.Add(new ColumnDefinition());
                pair.ColumnDefinitions.Add(new ColumnDefinition());
                var from = Section("对照", S(r, "from"), "#FFF2EA");
                var to = Section("当前", S(r, "to"), "#E8F6F0");
                from.Margin = new Thickness(0, 0, 4, 5);
                to.Margin = new Thickness(4, 0, 0, 5);
                Grid.SetColumn(to, 1);
                pair.Children.Add(from); pair.Children.Add(to); panel.Children.Add(pair);
            }
        }
        if (e.GetProperty("count").GetInt32() > rows.Length) panel.Children.Add(Body("仅显示前 200 条。请选定站点再比较。"));
        panel.Children.Add(Body("按网络编号比较，插入或删除网络可能造成后续编号错位。仅覆盖离线快照，不判断实际运行效果。"));
        Status.Text = "对比完成  ·  未调用模型";
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.ContextIdle, () => { if (title.IsVisible) Scroll.ScrollToVerticalOffset(Math.Max(0, panel.TranslatePoint(new Point(), Feed).Y - 16)); });
    }
    void ReviewChanges(JsonElement e, string summary)
    {
        if (busy || locked) return;
        var win = CompareWindow("只读复核  /  " + summary, 610);
        var root = new DockPanel { Margin = new Thickness(22) };
        win.Content = root;
        var info = Section("下面的差异和当前网络摘录会随问题发给 MiMoCode",
          "不附加历史对话和工程备注。不写入工程记忆，不允许修改工程。会话日志仍会保留。", "#E7F0FF");
        DockPanel.SetDock(info, Dock.Top); root.Children.Add(info);
        var actions = new StackPanel();
        var question = new TextBox { Text = "核对这些改动可能造成的影响，指出依据与待验证项。", AcceptsReturn = true, Height = 80, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Padding = new Thickness(9), Margin = new Thickness(0, 9, 0, 6) };
        actions.Children.Add(question);
        var buttons = new StackPanel { Orientation = Orientation.Horizontal };
        buttons.Children.Add(LinkButton("发送给 MiMoCode", () =>
        {
            var text = question.Text.Trim();
            if (text.Length == 0) { question.Focus(); return; }
            win.Close();
            SetStation(S(e, "station"));
            ReadOnly.IsChecked = true;
            local = failed = replayed = clarified = false;
            SetBusy(true);
            StartQuestion(text, focusStation, false, S(e, "baseline"));
        }));
        buttons.Children.Add(LinkButton("取消", win.Close));
        actions.Children.Add(buttons);
        DockPanel.SetDock(actions, Dock.Bottom); root.Children.Add(actions);
        var details = e.GetProperty("rows").EnumerateArray().Select(r => Delta(r) + "\n" + Values(r));
        var sources = e.GetProperty("contexts").EnumerateArray().Select(r => r.ToString());
        root.Children.Add(new ScrollViewer { Content = Section("", string.Join("\n\n", details.Concat(sources)), "#FFFFFF"), VerticalScrollBarVisibility = ScrollBarVisibility.Auto });
        win.ShowDialog();
    }
}
