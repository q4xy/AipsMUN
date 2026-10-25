(() => {
  const dialog = document.querySelector(".leadership-dossier-dialog");
  if (!dialog) return;

  const fields = {
    badge: dialog.querySelector("[data-dossier-badge]"),
    name: dialog.querySelector("[data-dossier-name]"),
    role: dialog.querySelector("[data-dossier-role]"),
    monogram: dialog.querySelector("[data-dossier-monogram]"),
    brief: dialog.querySelector("[data-dossier-brief]"),
    biography: dialog.querySelector("[data-dossier-biography]"),
    mandate: dialog.querySelector("[data-dossier-mandate]")
  };
  let activeTrigger;

  document.querySelectorAll("[data-profile-dossier]").forEach(button => {
    button.addEventListener("click", () => {
      const profile = button.closest(".leadership-card");
      if (!profile) return;

      fields.badge.textContent = profile.dataset.profileBadge;
      fields.name.textContent = profile.dataset.profileName;
      fields.role.textContent = profile.dataset.profileRole;
      fields.monogram.textContent = profile.dataset.profileMonogram;
      fields.brief.textContent = profile.dataset.profileBrief;
      fields.biography.textContent = profile.dataset.profileBiography;
      fields.mandate.textContent = profile.dataset.profileMandate;
      activeTrigger = button;
      dialog.showModal();
    });
  });

  dialog.querySelectorAll(".leadership-dossier-close, .leadership-dossier-dismiss").forEach(button => {
    button.addEventListener("click", () => dialog.close());
  });

  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });

  dialog.addEventListener("close", () => {
    activeTrigger?.focus();
    activeTrigger = undefined;
  });
})();
