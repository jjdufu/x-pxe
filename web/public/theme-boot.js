// 防闪烁：React 挂载前同步应用明暗模式（同源外部脚本，满足严格 CSP）。
(function () {
  var choice;
  try {
    choice = window.localStorage.getItem("xpxe.theme.mode");
    if (choice !== "light" && choice !== "dark" && choice !== "system") {
      var legacy = JSON.parse(window.localStorage.getItem("xpxe.theme.v1") || "null");
      choice = legacy && (legacy.mode === "light" || legacy.mode === "dark" || legacy.mode === "system") ? legacy.mode : "system";
    }
  } catch {
    choice = "system";
  }
  var dark;
  try {
    dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    dark = false;
  }
  var mode = choice === "system" ? (dark ? "dark" : "light") : choice;
  document.documentElement.setAttribute("data-theme", mode === "dark" ? "dark" : "light");
})();
