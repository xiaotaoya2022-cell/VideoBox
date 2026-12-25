using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyTitle("VideoBox Setup")]
[assembly: AssemblyDescription("VideoBox 安装程序")]
[assembly: AssemblyProduct("VideoBox")]
[assembly: AssemblyCompany("VideoBox Contributors")]
[assembly: AssemblyVersion("2.0.0.0")]
[assembly: AssemblyFileVersion("2.0.0.0")]

namespace VideoBoxSetup
{
    internal static class Program
    {
        private const int TrailerSize = 48;
        private const string Magic = "VBSUITE1";
        private const string UiExeName = "VideoBox Setup.exe";

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                Run(args);
                return 0;
            }
            catch (Exception ex)
            {
                try
                {
                    MessageBox.Show(
                        "无法启动安装程序：\r\n" + ex.Message,
                        "VideoBox 安装程序",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
                catch
                {
                    // ignore
                }
                return 1;
            }
        }

        private static void Run(string[] args)
        {
            string self = Process.GetCurrentProcess().MainModule.FileName;
            long fileLength = new FileInfo(self).Length;
            if (fileLength < TrailerSize)
            {
                throw new InvalidDataException("安装包数据不完整");
            }

            ulong buildId;
            ulong uiOffset;
            ulong uiSize;
            ulong coreOffset;
            ulong coreSize;

            using (FileStream fs = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (BinaryReader br = new BinaryReader(fs, Encoding.ASCII))
            {
                fs.Seek(fileLength - TrailerSize, SeekOrigin.Begin);
                string magic = Encoding.ASCII.GetString(br.ReadBytes(8));
                if (magic != Magic)
                {
                    throw new InvalidDataException("安装包数据校验失败");
                }
                buildId = br.ReadUInt64();
                uiOffset = br.ReadUInt64();
                uiSize = br.ReadUInt64();
                coreOffset = br.ReadUInt64();
                coreSize = br.ReadUInt64();
            }

            ulong payloadEnd = (ulong)(fileLength - TrailerSize);
            if (uiSize == 0 || coreSize == 0 || uiOffset + uiSize > payloadEnd || coreOffset + coreSize > payloadEnd)
            {
                throw new InvalidDataException("安装包数据不完整");
            }

            string cacheRoot = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "VideoBox Setup");
            string dirName = "ui-" + buildId.ToString("x16");
            string cacheDir = Path.Combine(cacheRoot, dirName);
            string readyMarker = Path.Combine(cacheDir, ".ready");

            string exeName = UiExeName;
            string exePath = Path.Combine(cacheDir, exeName);
            if (!(File.Exists(readyMarker) && File.Exists(exePath)))
            {
                Directory.CreateDirectory(cacheRoot);
                int pid = Process.GetCurrentProcess().Id;
                string tempZip = Path.Combine(cacheRoot, dirName + "." + pid + ".zip");
                string tempDir = cacheDir + ".tmp-" + pid;
                string toolPath = Path.Combine(cacheRoot, "7za.exe");
                try
                {
                    CopyRange(self, uiOffset, uiSize, tempZip);
                    if (Directory.Exists(tempDir))
                    {
                        Directory.Delete(tempDir, true);
                    }
                    Directory.CreateDirectory(tempDir);
                    ExtractWith7za(toolPath, tempZip, tempDir);
                    string candidate = Path.Combine(tempDir, UiExeName);
                    if (!File.Exists(candidate))
                    {
                        string[] exes = Directory.GetFiles(tempDir, "*.exe", SearchOption.TopDirectoryOnly);
                        if (exes.Length == 1)
                        {
                            exeName = Path.GetFileName(exes[0]);
                            candidate = exes[0];
                        }
                        else
                        {
                            throw new InvalidDataException("安装界面文件缺失");
                        }
                    }
                    File.WriteAllText(Path.Combine(tempDir, ".ready"), buildId.ToString("x16"));
                    if (Directory.Exists(cacheDir))
                    {
                        try
                        {
                            Directory.Delete(cacheDir, true);
                        }
                        catch
                        {
                            // another running instance may hold it
                        }
                    }
                    if (!Directory.Exists(cacheDir))
                    {
                        Directory.Move(tempDir, cacheDir);
                    }
                    else
                    {
                        try
                        {
                            Directory.Delete(tempDir, true);
                        }
                        catch
                        {
                            // ignore
                        }
                    }
                }
                finally
                {
                    try
                    {
                        if (File.Exists(tempZip))
                        {
                            File.Delete(tempZip);
                        }
                    }
                    catch
                    {
                        // ignore
                    }
                }
                exePath = Path.Combine(cacheDir, exeName);
                if (!File.Exists(exePath))
                {
                    throw new InvalidDataException("安装界面文件缺失");
                }
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.WorkingDirectory = cacheDir;
            psi.UseShellExecute = false;
            psi.EnvironmentVariables["VIDEOBOX_SETUP_PAYLOAD"] = self;
            psi.EnvironmentVariables["VIDEOBOX_SETUP_CORE_OFFSET"] = coreOffset.ToString();
            psi.EnvironmentVariables["VIDEOBOX_SETUP_CORE_SIZE"] = coreSize.ToString();
            psi.EnvironmentVariables["VIDEOBOX_SETUP_BUILD_ID"] = buildId.ToString("x16");
            psi.Arguments = JoinArguments(args);
            Process launched = Process.Start(psi);
            if (launched == null)
            {
                throw new InvalidOperationException("无法启动安装界面");
            }
        }

        private static string JoinArguments(string[] args)
        {
            if (args == null || args.Length == 0)
            {
                return string.Empty;
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < args.Length; i++)
            {
                if (i > 0)
                {
                    sb.Append(' ');
                }
                string arg = args[i] ?? string.Empty;
                bool needQuote = arg.Length == 0;
                foreach (char c in arg)
                {
                    if (char.IsWhiteSpace(c) || c == '"')
                    {
                        needQuote = true;
                        break;
                    }
                }
                if (!needQuote)
                {
                    sb.Append(arg);
                    continue;
                }
                sb.Append('"');
                int backslashes = 0;
                foreach (char c in arg)
                {
                    if (c == '\\')
                    {
                        backslashes++;
                    }
                    else if (c == '"')
                    {
                        sb.Append('\\', backslashes * 2 + 1);
                        sb.Append('"');
                        backslashes = 0;
                    }
                    else
                    {
                        if (backslashes > 0)
                        {
                            sb.Append('\\', backslashes);
                            backslashes = 0;
                        }
                        sb.Append(c);
                    }
                }
                if (backslashes > 0)
                {
                    sb.Append('\\', backslashes * 2);
                }
                sb.Append('"');
            }
            return sb.ToString();
        }

        private static void ExtractWith7za(string toolPath, string zipPath, string destDir)
        {
            // 7za 由构建阶段作为嵌入资源放入启动器，比 .NET 内置 ZipFile 解压快数倍
            using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream("7za.exe"))
            {
                if (res == null)
                {
                    throw new InvalidOperationException("安装包解压组件缺失");
                }
                using (FileStream fs = new FileStream(toolPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    res.CopyTo(fs);
                }
            }
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = toolPath;
            psi.Arguments = "x -bd -y \"" + zipPath + "\" \"-o" + destDir + "\"";
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            using (Process p = Process.Start(psi))
            {
                if (p == null)
                {
                    throw new InvalidOperationException("无法启动安装包解压组件");
                }
                p.WaitForExit();
                if (p.ExitCode != 0)
                {
                    throw new InvalidDataException("安装界面文件解压失败（代码 " + p.ExitCode + "）");
                }
            }
            try
            {
                File.Delete(toolPath);
            }
            catch
            {
                // ignore
            }
        }

        private static void CopyRange(string sourcePath, ulong offset, ulong size, string destPath)
        {
            const int bufferSize = 4 * 1024 * 1024;
            byte[] buffer = new byte[bufferSize];
            using (FileStream input = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream output = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                input.Seek((long)offset, SeekOrigin.Begin);
                ulong remaining = size;
                while (remaining > 0)
                {
                    int toRead = (int)Math.Min((ulong)bufferSize, remaining);
                    int read = input.Read(buffer, 0, toRead);
                    if (read <= 0)
                    {
                        throw new EndOfStreamException("安装包数据不完整");
                    }
                    output.Write(buffer, 0, read);
                    remaining -= (ulong)read;
                }
            }
        }
    }
}