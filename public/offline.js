const selector = document.querySelector("select");
const translated = Array.from(document.querySelectorAll("[data-te]"), (element) => [element, element.textContent]);
function setLanguage(language) {
  document.documentElement.lang = language;
  selector.value = language;
  for (const [element, english] of translated) {
    element.textContent = language === "te" ? element.dataset.te : english;
  }
}
try {
  if (localStorage.getItem("rescue-language") === "te") setLanguage("te");
} catch { /* Browser storage is optional. */ }
selector.addEventListener("change", () => {
  setLanguage(selector.value);
  try { localStorage.setItem("rescue-language", selector.value); } catch { /* Optional. */ }
});

// The same guides work as direct links and as the offline portal pages.
const fallback = location.pathname !== document.body.dataset.guide;
function showConnection() {
  document.querySelector("#unavailable").hidden = !navigator.onLine || !fallback;
  document.querySelector("#disconnected").hidden = navigator.onLine;
}
showConnection();
window.addEventListener("online", showConnection);
window.addEventListener("offline", showConnection);

async function prepareGuides() {
  const status = document.querySelector("#storage");
  // An unsuccessful first installation can leave serviceWorker.ready pending.
  const timeout = setTimeout(() => { status.dataset.state = "failed"; }, 30000);
  try {
    if (!("serviceWorker" in navigator)) throw new Error();
    if (!navigator.serviceWorker.controller) await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const files = ["/offline.html", "/operator-guide.html", "/offline.css", "/offline.js"];
    const saved = await Promise.all(files.map((file) => caches.match(file)));
    status.dataset.state = saved.every(Boolean) ? "ready" : "failed";
  } catch {
    status.dataset.state = "failed";
  } finally {
    clearTimeout(timeout);
  }
}
prepareGuides();
