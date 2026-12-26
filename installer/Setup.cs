// Standalone .NET Framework bootstrapper. No package manager, elevation or network.
using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Collections.Generic;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Diagnostics;

[assembly: AssemblyTitle("LogicForge·序匠 安装程序")]
[assembly: AssemblyProduct("LogicForge·序匠")]
[assembly: AssemblyVersion("2.1.0.0")]

internal sealed class Setup
{
    internal readonly string App, Skill, Link;
    readonly string backups;
    internal Setup(string programs, string profile, string desktop)
    {
        if (String.IsNullOrWhiteSpace(desktop) || String.IsNullOrWhiteSpace(profile) ||
            String.IsNullOrWhiteSpace(programs)) throw new IOException("未找到用户目录");
        App = Path.Combine(programs, "LogicForge");
        Skill = Path.Combine(profile, ".config", "mimocode", "skills", "tiaxmz-tgdwjp");
        backups = Path.Combine(profile, ".config", "mimocode", "LogicForge-Backups");
        Link = Path.Combine(desktop, "LogicForge·序匠.lnk");
    }

    static void CheckFolder(string dir)
    {
        if (File.Exists(dir)) throw new IOException("路径被文件占用：" + dir);
        if (Directory.Exists(dir) && (File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("请手动检查链接目录：" + dir);
    }

    static void Extract(string destination, bool skillOnly)
    {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read))
        {
            const string prefix = "tiaxmz-tgdwjp/";
            foreach (var entry in zip.Entries)
            {
                var file = entry.FullName.Replace('\\','/');
                if (skillOnly && !file.StartsWith(prefix, StringComparison.Ordinal)) continue;
                if (skillOnly) file = file.Substring(prefix.Length);
                if (file.EndsWith("/")) continue;
                if (file.Contains(":") || Path.IsPathRooted(file) || Array.IndexOf(file.Split('/'), "..") >= 0)
                    throw new InvalidDataException("安装包路径无效");
                string target = Path.GetFullPath(Path.Combine(destination, file));
                if (!target.StartsWith(destination + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("安装包路径越界");
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                entry.ExtractToFile(target, false);
            }
        }
        foreach (string f in skillOnly ? new[] { "SKILL.md", "scripts/io.js", "scripts/vendor/xlsx.full.min.js" } :
            new[] { "LogicForge.exe", "LogicForge.dll", "LogicForge.runtimeconfig.json", "skill/scripts/desktop.cjs", "LICENSE" })
            if (!File.Exists(Path.Combine(destination,f))) throw new InvalidDataException("安装包缺少 " + f);
    }

    internal static void Shortcut(string app, string file)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic link = shell.CreateShortcut(file);
            try
            {
                link.TargetPath = Path.Combine(app, "LogicForge.exe");
                link.WorkingDirectory = app;
                link.Description = "LogicForge·序匠";
                link.Save();
            }
            finally { Marshal.FinalReleaseComObject(link); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
        if (!File.Exists(file)) throw new IOException("无法创建快捷方式");
    }

    // Stage on the same volume as each target. Backups of skills must not be auto-discovered.
    internal string Install(bool withSkill, bool withLink, Action<string,string> createLink)
    {
        var id = DateTime.UtcNow.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N").Substring(0,8);
        string appTemp = App + ".new-" + id, appOld = App + ".backup-" + id;
        string skillTemp = Path.Combine(backups, "new-" + id), skillOld = Path.Combine(backups, id);
        string linkTemp = Path.Combine(Path.GetDirectoryName(Link), "LogicForge-" + id + ".lnk");
        var undo = new Stack<Action>();
        var saved = new List<string>();
        CheckFolder(App);
        if (Directory.Exists(App) && !File.Exists(Path.Combine(App, ".logicforge-install")))
            throw new IOException("目标目录不是本安装器管理的目录，请先移走：" + App);
        if (withSkill)
        {
            CheckFolder(Skill);
            CheckFolder(backups);
            if (Directory.Exists(Skill) && !File.Exists(Path.Combine(Skill,"SKILL.md")))
                throw new IOException("同名文件夹中没有 SKILL.md，请先检查或取消安装 Skill。");
        }
        Directory.CreateDirectory(appTemp);
        try
        {
            Extract(appTemp, false);
            File.WriteAllText(Path.Combine(appTemp, ".logicforge-install"), "LogicForge v2.1");
            if (withSkill)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Skill));
                Directory.CreateDirectory(skillTemp);
                Extract(skillTemp,true);
            }
            if (Directory.Exists(App))
            {
                Directory.Move(App,appOld);
                undo.Push(delegate { Directory.Move(appOld,App); });
                saved.Add(appOld);
            }
            Directory.Move(appTemp,App);
            undo.Push(delegate { Directory.Move(App,appTemp); });
            if (withSkill)
            {
                if (Directory.Exists(Skill))
                {
                    Directory.Move(Skill,skillOld);
                    undo.Push(delegate { Directory.Move(skillOld,Skill); });
                    saved.Add(skillOld);
                }
                Directory.Move(skillTemp,Skill);
                undo.Push(delegate { Directory.Move(Skill,skillTemp); });
            }
            if (withLink && !File.Exists(Link))
            {
                createLink(App,linkTemp);
                File.Move(linkTemp,Link);
            }
            return String.Join(Environment.NewLine,saved.ToArray());
        }
        catch (Exception error)
        {
            var failures = new List<string>();
            while (undo.Count > 0)
            {
                try { undo.Pop()(); }
                catch (Exception e) { failures.Add(e.Message); }
            }
            if (failures.Count > 0) throw new IOException(error.Message + "\n恢复不完整，请保留并检查备份：\n" +
                String.Join("\n", saved.ToArray()) + "\n" + String.Join("\n", failures.ToArray()));
            throw;
        }
        finally
        {
            // Only ephemeral staging paths allocated by this invocation.
            try { if (Directory.Exists(appTemp)) Directory.Delete(appTemp,true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            try { if (withSkill && Directory.Exists(skillTemp)) Directory.Delete(skillTemp,true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            try { if (File.Exists(linkTemp)) File.Delete(linkTemp); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }

#if !TEST
    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        try
        {
            var setup = new Setup(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs"),
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
            using (var mutex = new System.Threading.Mutex(false,"Local\\LogicForge.Setup"))
            {
                if (!mutex.WaitOne(0)) throw new IOException("已有安装任务正在运行。");
                setup.Show();
            }
        }
        catch (Exception e) { MessageBox.Show(e.Message,"LogicForge·序匠",MessageBoxButtons.OK,MessageBoxIcon.Error); }
    }

    void Show()
    {
        var form = new Form { Text="LogicForge·序匠  /  v2.1", Font=new Font("Microsoft YaHei UI",10),
            BackColor=Color.White, ForeColor=Color.FromArgb(26,49,78), FormBorderStyle=FormBorderStyle.FixedDialog,
            StartPosition=FormStartPosition.CenterScreen, MaximizeBox=false, MinimizeBox=false, AutoSize=true, AutoSizeMode=AutoSizeMode.GrowAndShrink };
        form.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var body=new FlowLayoutPanel { AutoSize=true, FlowDirection=FlowDirection.TopDown, WrapContents=false, Padding=new Padding(24) };
        form.Controls.Add(body);
        body.Controls.Add(new Label { Text="LogicForge·序匠", AutoSize=true,Font=new Font(form.Font.FontFamily,19,FontStyle.Bold) });
        body.Controls.Add(new Label {Text="仅安装到当前用户，请先关闭旧版本。\n"+App,AutoSize=true,MaximumSize=new Size(540,0),Margin=new Padding(4,10,4,12)});
        var skill = new CheckBox {Text="安装 MiMoCode 全局 Skill"+(Directory.Exists(Skill)?"（备份并替换现有版本）":""),Checked=true,AutoSize=true};
        var desktop = new CheckBox {Text=File.Exists(Link)?"保留桌面已有的同名快捷方式":"创建桌面快捷方式",Checked=true,Enabled=!File.Exists(Link),AutoSize=true};
        body.Controls.Add(skill); body.Controls.Add(desktop);
        var note=new Label {AutoSize=true,MaximumSize=new Size(505,0),Text="不更改账号、MCP 配置或工程文件。需另备 .NET 8 桌面运行时、Node.js、博图及相关授权。运行后可在左下角检测环境。", ForeColor=Color.SlateGray,Margin=new Padding(4,12,4,12)};
        body.Controls.Add(note);
        var button=new Button { Text="一键安装", AutoSize=true, Padding=new Padding(22,6,22,6),BackColor=Color.RoyalBlue, ForeColor=Color.White, FlatStyle=FlatStyle.Flat };
        body.Controls.Add(button);
        bool installed=false;
        button.Click+=delegate {
            button.Enabled=false;
            try
            {
                if (installed) { Process.Start(new ProcessStartInfo(App){UseShellExecute=true}); form.Close();return; }
                var saved=Install(skill.Checked,desktop.Checked,Shortcut);
                installed=true;
                skill.Enabled=desktop.Enabled=false;
                button.Text="打开安装目录";
                note.Text="安装完成。请启动 LogicForge.exe。"+(saved.Length>0?"\n已保留备份：\n"+saved:"");
            }
            catch(Exception e){MessageBox.Show(e.Message,form.Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
            finally {button.Enabled=true;}
        };
        Application.Run(form);
    }
#endif
}
