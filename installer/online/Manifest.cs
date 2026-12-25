using System;
using System.Collections.Generic;
using System.Text;
using System.Web.Script.Serialization;

namespace VideoBoxSetupOnline
{
    /// <summary>内嵌在线安装清单：版本、核心安装器下载地址 / 镜像前缀 / 大小 / SHA-256。</summary>
    public class Manifest
    {
        public string version;
        public string buildId;
        public string coreAsset;
        public string sha256;
        public long size;
        public string coreUrl;
        public string[] mirrors;
        public string offlineAsset;

        public static Manifest Parse(byte[] bytes)
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            string text = Encoding.UTF8.GetString(bytes);
            Dictionary<string, object> d = js.Deserialize<Dictionary<string, object>>(text);
            Manifest m = new Manifest();
            m.version = GetStr(d, "version");
            m.buildId = GetStr(d, "buildId");
            m.coreAsset = GetStr(d, "coreAsset");
            m.sha256 = GetStr(d, "sha256").ToLowerInvariant();
            m.size = GetLong(d, "size");
            m.coreUrl = GetStr(d, "coreUrl");
            m.offlineAsset = GetStr(d, "offlineAsset");
            List<string> ms = new List<string>();
            object mv;
            if (d.TryGetValue("mirrors", out mv) && mv != null)
            {
                System.Collections.IEnumerable en = mv as System.Collections.IEnumerable;
                if (en != null && !(mv is string))
                {
                    foreach (object o in en)
                    {
                        string s = o as string;
                        if (!string.IsNullOrEmpty(s)) ms.Add(s);
                    }
                }
            }
            m.mirrors = ms.ToArray();
            return m;
        }

        static string GetStr(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : "";
        }

        static long GetLong(Dictionary<string, object> d, string k)
        {
            object v;
            if (d.TryGetValue(k, out v) && v != null)
            {
                try { return Convert.ToInt64(v); } catch { }
            }
            return 0;
        }
    }
}