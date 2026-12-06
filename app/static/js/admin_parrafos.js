// Guardar y alternar modo de párrafos sin recargar la página
document.addEventListener("DOMContentLoaded", function () {
  const shell = document.querySelector(".parrafos-page-shell");
  if (!shell) return;

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf_token"]');
    return meta ? meta.getAttribute("content") : "";
  }

  function showFlash(message, category) {
    const container = document.querySelector(".container");
    if (!container || !message) return;
    const el = document.createElement("div");
    el.className = "flash-message " + (category || "info");
    el.textContent = message;
    container.insertBefore(el, container.firstChild);
    window.setTimeout(function () {
      el.remove();
    }, 4000);
  }

  function postFormAjax(url, formData) {
    return fetch(url, {
      method: "POST",
      body: formData,
      credentials: "same-origin",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          const err = new Error((data && data.error) || "Error en la solicitud");
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function setButtonBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = !!busy;
    btn.setAttribute("aria-busy", busy ? "true" : "false");
  }

  function applyCycleButtonState(btn, buttonClass, buttonText) {
    if (!btn) return;
    btn.classList.remove("btn-blue", "btn-red", "btn-green");
    if (buttonClass) btn.classList.add(buttonClass);
    btn.textContent = buttonText || btn.textContent;
  }

  function saveParagraphForm(form, saveBtn) {
    if (!form) return;
    setButtonBusy(saveBtn, true);
    postFormAjax(form.action, new FormData(form))
      .then(function (data) {
        showFlash(data.message || "Guardado.", "success");
      })
      .catch(function (err) {
        showFlash(
          (err.data && err.data.error) || err.message || "No se pudo guardar.",
          "error"
        );
      })
      .finally(function () {
        setButtonBusy(saveBtn, false);
      });
  }

  shell.querySelectorAll(".paragraph-save-btn").forEach(function (saveBtn) {
    saveBtn.addEventListener("click", function (event) {
      event.preventDefault();
      const form = document.getElementById(saveBtn.getAttribute("data-save-form"));
      saveParagraphForm(form, saveBtn);
    });
  });

  shell.querySelectorAll(".cycle-paragraph-mode-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const url = btn.getAttribute("data-cycle-url");
      if (!url) return;
      const fd = new FormData();
      fd.append("_csrf_token", getCsrfToken());
      setButtonBusy(btn, true);
      postFormAjax(url, fd)
        .then(function (data) {
          applyCycleButtonState(btn, data.button_class, data.button_text);
        })
        .catch(function (err) {
          showFlash(
            (err.data && err.data.error) || err.message || "No se pudo cambiar el modo.",
            "error"
          );
        })
        .finally(function () {
          setButtonBusy(btn, false);
        });
    });
  });

  const paragraphInfo = {
    "1": {
      title: "Párrafo 1 no registrados",
      text: "Este aviso se muestra en la página de consulta solo a quien no ha iniciado sesión. Si el botón está en Prendido, se ve el contenido. Si está en Apagado, no aparece."
    },
    "2": {
      title: "Párrafo 2 usuarios logueados",
      text: "Este aviso se muestra en la página de consulta solo a quien ya inició sesión. Si el botón está en Prendido, el usuario logueado lo ve. Si está en Apagado, no aparece."
    }
  };
  const paragraphInfoModal = document.getElementById("paragraphInfoModal");
  const paragraphInfoTitle = document.getElementById("paragraphInfoTitle");
  const paragraphInfoText = document.getElementById("paragraphInfoText");

  function closeParagraphInfo() {
    if (paragraphInfoModal) paragraphInfoModal.classList.add("d-none");
  }

  shell.querySelectorAll("[data-paragraph-info]").forEach(function (button) {
    button.addEventListener("click", function () {
      const info = paragraphInfo[button.getAttribute("data-paragraph-info")];
      if (!info || !paragraphInfoModal) return;
      if (paragraphInfoTitle) paragraphInfoTitle.textContent = info.title;
      if (paragraphInfoText) paragraphInfoText.textContent = info.text;
      paragraphInfoModal.classList.remove("d-none");
    });
  });

  const paragraphInfoClose = document.getElementById("paragraphInfoClose");
  const paragraphInfoCancel = document.getElementById("paragraphInfoCancel");
  if (paragraphInfoClose) paragraphInfoClose.addEventListener("click", closeParagraphInfo);
  if (paragraphInfoCancel) paragraphInfoCancel.addEventListener("click", closeParagraphInfo);
  if (paragraphInfoModal) {
    paragraphInfoModal.addEventListener("click", function (event) {
      if (event.target === paragraphInfoModal) closeParagraphInfo();
    });
  }
});
