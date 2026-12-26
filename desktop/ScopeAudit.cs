using System.Linq;
using System.Text.Json;
using System.Windows.Controls;
namespace LogicForge;

public partial class MainWindow
{
    static string ChangeList(JsonElement edits) => string.Join("\n", edits.EnumerateArray().Select(r =>
        $"{S(r, "plc")}   {S(r, "id")} N{S(r, "n")}   ·   {S(r, "op")}.{S(r, "pin")}      {S(r, "from")}  →  {S(r, "to")}"));

    void ShowScopeAudit(JsonElement a, string file)
    {
        var ok = a.GetProperty("ok").GetBoolean();
        var issues = string.Join("\n", a.GetProperty("issues").EnumerateArray().Select(i => i.GetString()));
        var caption = ok ? "全站离线复查  /  与审批一致" : "全站离线复查  /  需要核对";
        var body = Bubble(caption, ok ?
            $"{a.GetProperty("lines").GetArrayLength()} 台 PLC    ·    {S(a, "blocks")} 块    ·    {S(a, "tags")} 个变量定义\n{S(a, "matched")} 个目标块与批准稿一致，另 {S(a, "unchanged")} 个块源码未变化。各站采集时编译均为 0 错误、0 警告。"
            : issues, ok ? "#E3F6ED" : "#FFF0E2");
        var panel = (StackPanel)body.Parent;
        if (a.TryGetProperty("diff", out var plan)) panel.Children.Add(Section("批准的程序结构", plan.GetString() ?? "", "#FFFFFF"));
        var edits = a.GetProperty("changes");
        if (edits.GetArrayLength() > 0) panel.Children.Add(Section("审批内容", ChangeList(edits), "#FFFFFF"));
        var lines = a.GetProperty("lines");
        if (lines.GetArrayLength() > 0)
        {
            var rows = lines.EnumerateArray().Select(r => $"{S(r, "plc")}    {S(r, "blocks")} 块    {S(r, "tags")} 变量    源码异常 {S(r, "sourceIssues")}    编译错误 {S(r, "errors")}    警告 {S(r, "warnings")}");
            panel.Children.Add(new Expander { Header = "查看各站复查明细", Content = Section("", string.Join("\n", rows), "#FFFFFF") });
        }
        panel.Children.Add(Section("范围限制", "依据已提取的 PLC 源码及变量定义。未验证 HMI、现场通信、设备动作及运行时序。涉及除法时需测试分母为零和清零同周期触发。", "#FFF7E5"));
        panel.Children.Add(LinkButton("查看复查报告所在目录", () => Reveal(System.IO.Path.GetDirectoryName(file)!)));
        Status.Text = caption + "   ·   未调用模型";
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.ContextIdle, () => { if (body.IsVisible) Scroll.ScrollToTop(); });
    }
}
