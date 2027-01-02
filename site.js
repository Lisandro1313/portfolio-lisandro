(function () {
  const spanish = window.SPANISH;
  const fields = [
    ["data-t", (el) => el.textContent, (el, v) => (el.textContent = v)],
    ["data-t-label", (el) => el.getAttribute("aria-label"), (el, v) => el.setAttribute("aria-label", v)],
    ["data-t-alt", (el) => el.alt, (el, v) => (el.alt = v)],
  ];
  const texts = [];
  for (const [attribute, read, write] of fields) {
    document.querySelectorAll("[" + attribute + "]").forEach((el) => {
      texts.push({ el, key: el.getAttribute(attribute), english: read(el), write });
    });
  }

  function setLanguage(lang) {
    const isSpanish = lang === "es";
    document.documentElement.lang = lang;
    texts.forEach((t) => t.write(t.el, isSpanish ? (spanish[t.key] ?? t.english) : t.english));
    // "View code" alone says nothing to someone using a screen reader
    document.querySelectorAll(".work, .feature").forEach((work) => {
      const name = work.querySelector("h3").textContent;
      work.querySelectorAll(".links a").forEach((a) => a.setAttribute("aria-label", a.textContent + ": " + name));
    });
    const cv = document.getElementById("cv"); // only on the home page
    if (cv) cv.href = "/cv-" + lang + ".pdf";
    document.querySelectorAll("button[data-lang]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
    });
  }

  // localStorage can be blocked by the browser
  function savedLanguage() {
    try {
      return localStorage.getItem("site-lang");
    } catch {
      return null;
    }
  }

  document.querySelectorAll("button[data-lang]").forEach((b) => {
    b.addEventListener("click", () => {
      setLanguage(b.dataset.lang);
      history.replaceState(null, "", location.pathname + location.hash); // an old ?lang= would win on reload
      try {
        localStorage.setItem("site-lang", b.dataset.lang);
      } catch {}
    });
  });

  const requested = new URLSearchParams(location.search).get("lang");
  setLanguage((requested || savedLanguage()) === "es" ? "es" : "en");
})();
