/* Estúdio de Sites — esqueleto técnico. Sem JavaScript ou com "reduzir movimento", a página já está
 * completa: isto só abre o menu no celular e anima a entrada do que já está visível. */
(() => {
  "use strict";
  const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const todos = (seletor, raiz = document) => Array.from(raiz.querySelectorAll(seletor));

  // menu no celular
  const botao = document.querySelector(".menu-botao"), menu = document.querySelector("#menu");
  if (botao && menu) {
    const fechar = () => { menu.classList.remove("aberto"); botao.setAttribute("aria-expanded", "false"); };
    botao.addEventListener("click", () => {
      const abrir = !menu.classList.contains("aberto");
      menu.classList.toggle("aberto", abrir);
      botao.setAttribute("aria-expanded", String(abrir));
    });
    menu.addEventListener("click", (e) => { if (e.target.closest("a")) fechar(); });
    addEventListener("keydown", (e) => { if (e.key === "Escape" && menu.classList.contains("aberto")) { fechar(); botao.focus(); } });
  }

  // revelações: irmãos entram em cascata
  const alvos = todos("[data-surge]");
  alvos.forEach((el) => { el.style.setProperty("--ordem", [...el.parentElement.children].filter((f) => f.hasAttribute("data-surge")).indexOf(el)); });
  if (reduzido || !("IntersectionObserver" in window)) alvos.forEach((el) => el.classList.add("surgiu"));
  else {
    const obs = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("surgiu"); obs.unobserve(e.target); } }), { threshold: 0.2, rootMargin: "0px 0px -6% 0px" });
    alvos.forEach((el) => obs.observe(el));
  }
})();
