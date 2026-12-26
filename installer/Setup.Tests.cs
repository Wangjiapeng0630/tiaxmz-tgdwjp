using System;
using System.IO;

internal static class SetupTests
{
    static void Check(bool test,string reason) { if(!test)throw new Exception(reason); }
    static void Main()
    {
        string root=Path.Combine(Path.GetTempPath(),"LogicForgeTest-"+Guid.NewGuid().ToString("N"));
        var s=new Setup(Path.Combine(root,"Programs"),root,root);
        Directory.CreateDirectory(root);
        try
        {
            string config=Path.Combine(root,".config","mimocode","mimocode.jsonc");
            Directory.CreateDirectory(Path.GetDirectoryName(config));
            File.WriteAllText(config,"keep");
            s.Install(false,false,null);
            Check(!Directory.Exists(s.Skill) && !File.Exists(s.Link),"optional components");
            File.WriteAllText(Path.Combine(s.App,"custom"),"prior");
            Directory.CreateDirectory(s.Skill);
            File.WriteAllText(Path.Combine(s.Skill,"SKILL.md"),"custom skill");
            bool failed=false;
            try { s.Install(true,true,delegate { throw new IOException("simulated failure"); }); }
            catch(IOException ex){failed=ex.Message=="simulated failure";}
            Check(failed && File.ReadAllText(Path.Combine(s.App,"custom"))=="prior" &&
              File.ReadAllText(Path.Combine(s.Skill,"SKILL.md"))=="custom skill","rollback");
            string[] backups=s.Install(true,true,Setup.Shortcut)
                .Split(new[]{Environment.NewLine},StringSplitOptions.RemoveEmptyEntries);
            Check(backups.Length==2 && File.Exists(Path.Combine(backups[0],"custom")) &&
                File.ReadAllText(Path.Combine(backups[1],"SKILL.md"))=="custom skill","backup");
            Check(File.Exists(Path.Combine(s.App,"LogicForge.exe")) && File.Exists(Path.Combine(s.Skill,"scripts","desktop.cjs")),"installed");
            var shortcut = File.ReadAllBytes(s.Link);
            Check(shortcut.Length > 32,"desktop shortcut creation");
            s.Install(true,true,delegate { throw new Exception("existing link was not preserved"); });
            Check(File.ReadAllText(config)=="keep" && Convert.ToBase64String(File.ReadAllBytes(s.Link))==Convert.ToBase64String(shortcut),"configuration");
            File.Delete(Path.Combine(s.App,".logicforge-install"));
            try {s.Install(false,false,null);throw new Exception("unexpected overwrite");}catch(IOException){}
            Console.WriteLine("PASS: isolated installer / optional Skill / upgrade / backups / rollback / unowned directory / settings");
        }
        finally {Directory.Delete(root,true);}
    }
}
