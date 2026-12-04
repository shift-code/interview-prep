using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace InterviewPrep;

/// <summary>
/// Keeps the user's Anthropic API key on disk encrypted with Windows DPAPI (CurrentUser scope),
/// so only the same Windows account on the same machine can decrypt it.
/// </summary>
public sealed class SecretStore(string directory) : ISecretStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("InterviewPrep.ApiKey.v1");
    private readonly string _path = Path.Combine(directory, "apikey.bin");

    public string? Read()
    {
        try
        {
            if (!File.Exists(_path)) return null;
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(_path), Entropy, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(plain);
        }
        catch (Exception e) when (e is CryptographicException or IOException or UnauthorizedAccessException)
        {
            return null; // copied from another account/machine, or unreadable: treat as absent
        }
    }

    public void Write(string? key)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            if (File.Exists(_path)) File.Delete(_path);
            return;
        }
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var cipher = ProtectedData.Protect(Encoding.UTF8.GetBytes(key.Trim()), Entropy, DataProtectionScope.CurrentUser);
        // Write to a temp file first so a crash mid-write never leaves a corrupt key behind.
        var tmp = _path + ".tmp";
        File.WriteAllBytes(tmp, cipher);
        File.Move(tmp, _path, overwrite: true);
    }
}
