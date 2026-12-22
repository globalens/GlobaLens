"use strict";
const samples = JSON.parse(document.getElementById("data").textContent);
const decisions = new Map();
const language = document.getElementById("language");
const perLanguage = new Map();
for (const row of samples) {
  if (!perLanguage.has(row.language)) {
    perLanguage.set(row.language, []);
    const option = document.createElement("option");
    option.value = row.language;
    option.textContent = new Intl.DisplayNames(["en"], { type: "language" }).of(row.language);
    language.append(option);
  }
  perLanguage.get(row.language).push(row);
}
let index = 0;
function show() {
  const group = perLanguage.get(language.value) ?? [];
  const row = group[index];
  const source = document.getElementById("source");
  source.textContent = row?.title ?? "";
  source.lang = row?.language ?? "und";
  source.dir = row?.direction ?? "auto";
  document.getElementById("target").textContent = row?.text ?? "";
  document.getElementById("model").textContent = row ? "Model revision " + row.model : "";
  document.getElementById("count").textContent = row ? (index + 1) + " of " + group.length : "No samples";
  document.getElementById("prev").disabled = index === 0;
  document.getElementById("next").disabled = index >= group.length - 1;
  for (const button of document.querySelectorAll("[data-grade]")) {
    button.disabled = !row;
    button.setAttribute("aria-pressed", String(row && decisions.get(row.key) === button.dataset.grade));
  }
}
language.addEventListener("change", () => { index = 0; show(); });
document.getElementById("prev").addEventListener("click", () => { index--; show(); });
document.getElementById("next").addEventListener("click", () => { index++; show(); });
for (const button of document.querySelectorAll("[data-grade]")) {
  button.addEventListener("click", () => {
    const row = perLanguage.get(language.value)[index];
    decisions.set(row.key, button.dataset.grade);
    show();
  });
}
document.getElementById("save").addEventListener("click", () => {
  const data = {
    reviewed_outputs: samples.filter(row => row.valid && decisions.get(row.key) === "adequate").map(row => row.key),
    assessments: {},
    judgments: samples.filter(row => decisions.has(row.key)).map(row => ({
      language: row.language, model: row.model, headline: row.headline, key: row.key,
      judgment: decisions.get(row.key)
    }))
  };
  const file = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "translation-review.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
show();
