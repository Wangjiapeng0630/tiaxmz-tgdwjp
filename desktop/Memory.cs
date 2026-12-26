using System;
using System.Linq;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace LogicForge;
public partial class MainWindow
{
    JsonElement memory;

    static string Usage(JsonElement data) => data.ValueKind != JsonValueKind.Object
        ? "模型未报告完整用量"
        : $"Token {S(data, "total")}   ·   输入 {S(data, "input")}   ·   缓存读取 {S(data, "cacheRead")}   ·   输出 {S(data, "output")}   ·   推理 {S(data, "reasoning")}";

    static string ScopeName(string station) => station.Length > 0 ? station : "全部站点";
    int Count(JsonElement record) => record.GetProperty("items").GetArrayLength();
    void UpdateMemoryBadge()
    {
        MemoryButton.Content = "工程记忆";
        MemoryButton.ToolTip = "查看、续接或清除本机工程记忆";
        if (memory.ValueKind != JsonValueKind.Object) return;
        var records = memory.GetProperty("scopes").EnumerateArray().ToArray();
        var current = records.FirstOrDefault(r => S(r, "station") == focusStation);
        if (current.ValueKind != JsonValueKind.Object) return;
        var count = Count(current);
        var active = S(current, "enabled") == "True";
        var caption = count > 0 ? (active ? $"  ·  {count} 轮" : "  ·  暂停") : records.Any(r => Count(r) > 0) ? "  ·  可续接" : "";
        MemoryButton.Content = "工程记忆" + caption;
        MemoryButton.ToolTip = ScopeName(focusStation) + (active ? $"  ·  下次发送带入最近 {Math.Min(count, 3)} 轮摘要" : "  ·  暂停旧对话") +
            (S(current, "note").Length > 0 ? "  ·  含工程备注" : "");
    }
    void OpenMemory(object sender, RoutedEventArgs e)
    {
        if (busy || memory.ValueKind != JsonValueKind.Object) return;
        var dialog = new Window
        {
            Owner = this,
            Title = "工程记忆  /  " + Project.Text,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Width = 760,
            Height = 650,
            MinHeight = 455,
            MinWidth = 650,
            Background = ColorOf("#F3F7FB"),
            FontFamily = FontFamily,
            FontSize = 14
        };
        var root = new DockPanel { Margin = new Thickness(22) };
        dialog.Content = root;
        var head = new StackPanel();
        DockPanel.SetDock(head, Dock.Top);
        root.Children.Add(head);
        var records = memory.GetProperty("scopes").EnumerateArray().ToArray();
        var select = new ComboBox { Padding = new Thickness(8, 5, 8, 5), ItemsSource = records.Select(r => ScopeName(S(r, "station")) + "     /     " + Count(r) + " 轮" + (S(r, "note").Length > 0 ? "  ·  有备注" : "")).ToArray() };
        head.Children.Add(select);
        head.Children.Add(Section("工程指纹  " + S(memory, "version") + "     ·     按站点独立保存，全部站点单独记录",
            "发送给 AI 时会附上所选范围的备注和最近 3 轮摘要。历史结论需核对，不继承修改授权。", "#E7F0FF"));
        head.Children.Add(Body("工程备注   /   记录工艺口径、约束与待核实事项，请勿填入密钥"));
        var note = new TextBox
        {
            MaxLength = 800,
            Height = 76,
            Margin = new Thickness(0, 6, 0, 5),
            AcceptsReturn = true,
            Padding = new Thickness(9),
            TextWrapping = TextWrapping.Wrap,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            BorderBrush = ColorOf("#BCCFE5")
        };
        head.Children.Add(note);
        var actions = new StackPanel { Orientation = Orientation.Horizontal };
        DockPanel.SetDock(actions, Dock.Bottom);
        root.Children.Add(actions);
        var history = new StackPanel();
        root.Children.Add(new ScrollViewer { Content = history, VerticalScrollBarVisibility = ScrollBarVisibility.Auto });
        JsonElement Selected() => records[select.SelectedIndex];
        void Apply(string action, string? draft = null)
        {
            var r = Selected();
            var station = S(r, "station");
            if (action == "clear" && MessageBox.Show(dialog, "清除「" + ScopeName(station) + "」的备注和对话摘要？会话日志与工程文件会保留。", "清除本机记忆", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            if (action != "save" && action != "clear" && note.Text != S(r, "note") && MessageBox.Show(dialog, "备注尚未保存。放弃本次编辑？", "工程记忆", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
            dialog.Close();
            if (action == "resume")
            {
                SetStation(station);
                ReadOnly.IsChecked = true;
                if (Count(r) > 0)
                {
                    var last = r.GetProperty("items").EnumerateArray().Last();
                    Bubble("已续接  /  " + ScopeName(station) + "  ·  历史摘录，未重新验证", S(last, "question") + "\n\n" + S(last, "reply"), "#EFF5FB");
                }
                if (draft != null) Prompt.Text = draft;
                Prompt.CaretIndex = Prompt.Text.Length;
                Prompt.Focus();
            }
            SetBusy(false);
            Post(new { type = "memory", station, action, revision = S(r, "revision"), note = note.Text });
            Status.Text = ScopeName(station) + "  ·  " + (action == "save" ? "保存工程备注" : action == "clear" ? "清除本机记忆" : "已选择续接范围，发送后调用模型");
        }
        actions.Children.Add(LinkButton("续接此范围", () => Apply("resume")));
        actions.Children.Add(LinkButton("保存备注", () => Apply("save")));
        actions.Children.Add(LinkButton("清除此范围", () => Apply("clear")));
        actions.Children.Add(LinkButton("关闭", dialog.Close));
        int previous = 0;
        void Render()
        {
            history.Children.Clear();
            var r = Selected();
            note.Text = S(r, "note");
            if (Count(r) == 0) history.Children.Add(Body("还没有完成的诊断。可先保存工程备注。"));
            foreach (var item in r.GetProperty("items").EnumerateArray().Reverse())
            {
                var when = DateTimeOffset.Parse(S(item, "at")).ToLocalTime().ToString("MM-dd HH:mm");
                var question = S(item, "question");
                var networks = string.Join("  ·  ", item.GetProperty("networks").EnumerateArray().Select(n => n.ToString()));
                history.Children.Add(Section(when + "    /    " + Usage(item.GetProperty("usage")), question, "#EAF1FC"));
                var localPages = item.TryGetProperty("local", out var pages) ? string.Join("  ·  ", pages.EnumerateArray().Select(n => n.ToString())) : "";
                var sources = networks.Length > 0 ? "模型回读    " + networks : localPages.Length > 0 ? "本机取证    " + localPages : "本轮无网络回读";
                history.Children.Add(Section(sources, S(item, "reply"), "#FFFFFF"));
                history.Children.Add(LinkButton("带入原问题核对", () =>
                {
                    if (Prompt.Text.Length == 0 || MessageBox.Show(dialog, "替换当前输入框草稿？", "工程记忆", MessageBoxButton.YesNo) == MessageBoxResult.Yes) Apply("resume", question);
                }));
            }
        }
        select.SelectedIndex = Math.Max(0, Array.FindIndex(records, r => S(r, "station") == focusStation));
        Render();
        previous = select.SelectedIndex;
        select.SelectionChanged += (_, _) =>
        {
            if (previous == select.SelectedIndex) return;
            if (note.Text != S(records[previous], "note") && MessageBox.Show(dialog, "切换范围会放弃未保存的备注，是否继续？", "工程记忆", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes)
            {
                select.SelectedIndex = previous;
                return;
            }
            previous = select.SelectedIndex;
            Render();
        };
        dialog.ShowDialog();
    }
}
