using System.Globalization;

namespace InterviewPrep;

/// <summary>
/// Strings of the native shell (dialogs shown outside the web UI). English and Russian only,
/// chosen by the OS UI culture: ru* is Russian, anything else English.
/// </summary>
internal static class HostStrings
{
    private static readonly bool Ru =
        string.Equals(CultureInfo.CurrentUICulture.TwoLetterISOLanguageName, "ru", StringComparison.OrdinalIgnoreCase);

    private static string T(string en, string ru) => Ru ? ru : en;

    public static string Title => "Interview Prep";

    public static string FatalError(string message, string logPath) =>
        T("An unexpected error occurred:\n\n" + message + "\n\nDetails are written to " + logPath,
          "Произошла непредвиденная ошибка:\n\n" + message + "\n\nПодробности записаны в " + logPath);

    public static string WebViewMissing => T(
        "Microsoft Edge WebView2 Runtime is required to run this app. " +
        "It is usually already part of Windows 10/11, but it was not found on this computer.\n\n" +
        "Open the download page? After installing it, start Interview Prep again.",
        "Для работы приложения нужен компонент Microsoft Edge WebView2 Runtime. " +
        "Обычно он уже есть в Windows 10/11, но на этом компьютере его не нашлось.\n\n" +
        "Открыть страницу загрузки? После установки запусти Interview Prep снова.");

    public static string WebViewStartFailed(string message, string dataDir) => T(
        "Could not start the embedded browser (WebView2):\n\n" + message +
        "\n\nTry restarting the app. If the error persists, reinstall WebView2 Runtime " +
        "or check access to the folder\n" + dataDir,
        "Не удалось запустить встроенный браузер (WebView2):\n\n" + message +
        "\n\nПопробуй перезапустить приложение. Если ошибка повторяется — переустанови WebView2 Runtime " +
        "или проверь доступ к папке\n" + dataDir);

    public static string PageUnresponsive => T(
        "The page is not responding. Reload it?\n\nYour progress is saved; only the answer text you are " +
        "currently typing may be lost.",
        "Страница не отвечает. Перезагрузить её?\n\nПрогресс сохранён, " +
        "может потеряться только текст ответа, который ты сейчас пишешь.");

    public static string BrowserKeepsCrashing => T(
        "The embedded browser keeps crashing. Restart the app; if that does not help, " +
        "reinstall Microsoft Edge WebView2 Runtime.",
        "Встроенный браузер постоянно падает. Перезапусти приложение; " +
        "если не поможет — переустанови Microsoft Edge WebView2 Runtime.");

    public static string BrowserCrashedReloading => T(
        "The embedded browser exited unexpectedly. The page will be reloaded; your progress is saved.",
        "Встроенный браузер неожиданно завершился. Страница будет перезагружена, " +
        "прогресс сохранён.");
}
