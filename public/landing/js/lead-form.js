/*
 * Sends the marketing site's two enquiry forms to the app.
 *
 * Shared by all six pages on purpose: the forms are byte-identical copies, and a handler pasted
 * into each page would mean finding six places the next time anything changes here.
 *
 * The endpoint is relative. One service answers both names, so on qimby.ai /api/leads is the
 * same origin as the page — no CORS to arrange, and the server's Origin check still protects it.
 */
(() => {
  const ENDPOINT = "/api/leads";

  /** Everything the person filled in, hidden honeypot included — the server decides about that. */
  const payload = (form) => {
    const body = {};
    new FormData(form).forEach((value, key) => {
      if (typeof value === "string") body[key] = value;
    });
    body.kind = form.dataset.lead;
    body.page = location.pathname;
    return body;
  };

  /**
   * On success the fields go away and the thank-you takes their place, so the card reads as an
   * answer rather than a form that might need sending again. The heading and the close button
   * stay: without them the dialog looks broken.
   */
  const keep = (el) => el.tagName === "H2" || el.classList.contains("x") || el.classList.contains("ok");

  const showThanks = (form) => {
    Array.from(form.children).forEach((el) => {
      if (keep(el)) return;
      if (el.dataset.leadShown === undefined) el.dataset.leadShown = el.style.display || "";
      el.style.display = "none";
    });
    const ok = form.querySelector(".ok");
    if (ok) ok.style.display = "block";
  };

  /** Put the form back, so reopening the dialog does not show an empty card. */
  const reset = (form) => {
    Array.from(form.children).forEach((el) => {
      if (el.dataset.leadShown === undefined) return;
      el.style.display = el.dataset.leadShown;
      delete el.dataset.leadShown;
    });
    const ok = form.querySelector(".ok");
    if (ok) ok.style.display = "none";
    const err = form.querySelector("[data-lead-error]");
    if (err) err.remove();
    form.reset();
  };

  const showError = (form, submit) => {
    let err = form.querySelector("[data-lead-error]");
    if (!err) {
      err = document.createElement("p");
      err.setAttribute("data-lead-error", "");
      err.style.cssText = "color:#c0392b;margin:.5rem 0 0";
      (submit || form).insertAdjacentElement("beforebegin", err);
    }
    err.textContent = "Couldn't send that — please try again in a moment.";
  };

  document.querySelectorAll("form[data-lead]").forEach((form) => {
    const submit = form.querySelector('button[type="submit"]');

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (form.dataset.leadSending) return; // a second click must not send a second enquiry
      form.dataset.leadSending = "1";
      if (submit) submit.disabled = true;
      const err = form.querySelector("[data-lead-error]");
      if (err) err.remove();

      try {
        const res = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload(form)),
        });
        if (!res.ok) throw new Error(String(res.status));
        showThanks(form);
      } catch {
        showError(form, submit);
      } finally {
        delete form.dataset.leadSending;
        if (submit) submit.disabled = false;
      }
    });

    // Both forms live in a <dialog>; closing it is the natural moment to put the card back.
    const dlg = form.closest("dialog");
    if (dlg) dlg.addEventListener("close", () => reset(form));
  });
})();
