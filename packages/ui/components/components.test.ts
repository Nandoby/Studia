import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import UiButton from "./UiButton.vue";
import UiCard from "./UiCard.vue";
import UiLogo from "./UiLogo.vue";
import UiSelectField from "./UiSelectField.vue";
import UiTextField from "./UiTextField.vue";
import UiThemeSwitch from "./UiThemeSwitch.vue";

describe("UiButton", () => {
  it("est un bouton de type button par défaut (pas de soumission accidentelle)", () => {
    const w = mount(UiButton, { slots: { default: "Envoyer" } });
    expect(w.element.tagName).toBe("BUTTON");
    expect(w.attributes("type")).toBe("button");
    expect(w.text()).toBe("Envoyer");
  });

  it("pendant le chargement, reste focusable mais ignore les clics", async () => {
    const onClick = vi.fn();
    const w = mount(UiButton, {
      props: { loading: true, onClick },
      slots: { default: "Envoyer" },
      attachTo: document.body,
    });
    expect(w.attributes("aria-disabled")).toBe("true");
    expect(w.attributes("disabled")).toBeUndefined(); // le focus n'est pas perdu (2.4.3)
    (w.element as HTMLButtonElement).focus();
    expect(document.activeElement).toBe(w.element);
    await w.trigger("click");
    expect(onClick).not.toHaveBeenCalled();
    w.unmount();
  });

  it("désactive vraiment le bouton avec la prop disabled", () => {
    const w = mount(UiButton, { props: { disabled: true } });
    expect(w.attributes("disabled")).toBeDefined();
  });

  it("garde un texte encre sur le surligneur (variante accent)", () => {
    const w = mount(UiButton, { props: { variant: "accent" } });
    expect(w.classes()).toContain("text-on-accent");
    expect(w.classes()).not.toContain("text-white");
  });

  it("émet le clic", async () => {
    const w = mount(UiButton);
    await w.trigger("click");
    expect(w.emitted("click")).toHaveLength(1);
  });
});

describe("UiTextField", () => {
  it("associe le libellé au champ", () => {
    const w = mount(UiTextField, { props: { label: "Email du parent" } });
    const input = w.get("input");
    expect(w.get("label").attributes("for")).toBe(input.attributes("id"));
    expect(input.attributes("aria-invalid")).toBeUndefined();
  });

  it("relie l'aide et l'erreur au champ et le marque invalide", () => {
    const w = mount(UiTextField, {
      props: { label: "Email", hint: "Celui de ton parent", error: "Adresse invalide" },
    });
    const input = w.get("input");
    const describedBy = input.attributes("aria-describedby")?.split(" ") ?? [];
    expect(describedBy).toHaveLength(2);
    for (const id of describedBy) expect(w.find(`[id="${id}"]`).exists()).toBe(true);
    expect(input.attributes("aria-invalid")).toBe("true");
    expect(w.text()).toContain("Adresse invalide");
  });

  it("affiche la mention obligatoire et transmet les attributs libres au champ", () => {
    const w = mount(UiTextField, {
      props: { label: "Email", required: true, requiredLabel: "obligatoire" },
      attrs: { placeholder: "prenom@exemple.fr", maxlength: "254" },
    });
    expect(w.get("label").text()).toContain("(obligatoire)");
    expect(w.get("input").attributes("placeholder")).toBe("prenom@exemple.fr");
    expect(w.get("input").attributes("maxlength")).toBe("254");
    expect(w.attributes("placeholder")).toBeUndefined();
  });

  it("met à jour le modèle", async () => {
    const w = mount(UiTextField, { props: { label: "Prénom", modelValue: "" } });
    await w.get("input").setValue("Léa");
    expect(w.emitted("update:modelValue")?.[0]).toEqual(["Léa"]);
  });
});

describe("UiSelectField", () => {
  const options = [
    { value: "1", label: "janvier" },
    { value: "2", label: "février" },
  ];

  it("associe le libellé, propose une première option vide désactivée", () => {
    const w = mount(UiSelectField, { props: { label: "Mois", options, placeholder: "Choisis" } });
    const select = w.get("select");
    expect(w.get("label").attributes("for")).toBe(select.attributes("id"));
    const [first] = w.findAll("option");
    expect(first?.text()).toBe("Choisis");
    expect(first?.attributes("disabled")).toBeDefined();
    expect(w.findAll("option")).toHaveLength(3);
  });

  it("relie l'erreur, marque le champ invalide et émet le choix", async () => {
    const w = mount(UiSelectField, {
      props: { label: "Mois", options, error: "Choisis un mois", modelValue: "" },
    });
    const select = w.get("select");
    expect(select.attributes("aria-invalid")).toBe("true");
    const describedBy = select.attributes("aria-describedby") ?? "";
    expect(w.get(`[id="${describedBy}"]`).text()).toBe("Choisis un mois");
    await select.setValue("2");
    expect(w.emitted("update:modelValue")?.[0]).toEqual(["2"]);
  });
});

describe("UiCard", () => {
  it("rend une section par défaut et accepte un autre élément", () => {
    expect(mount(UiCard).element.tagName).toBe("SECTION");
    expect(mount(UiCard, { props: { as: "article" } }).element.tagName).toBe("ARTICLE");
  });
});

describe("UiLogo", () => {
  it("expose un seul nom accessible fourni par l'appelant", () => {
    const w = mount(UiLogo, { props: { label: "Studia, accueil" } });
    expect(w.attributes("role")).toBe("img");
    expect(w.attributes("aria-label")).toBe("Studia, accueil");
    expect(w.get("svg").attributes("aria-hidden")).toBe("true");
  });
});

describe("UiThemeSwitch", () => {
  const labels = { system: "Auto", light: "Clair", dark: "Sombre" };

  it("est un groupe de boutons radio légendé", () => {
    const w = mount(UiThemeSwitch, { props: { legend: "Thème", labels, modelValue: "dark" } });
    expect(w.get("legend").text()).toBe("Thème");
    expect(w.findAll('input[type="radio"]')).toHaveLength(3);
    expect((w.get('[data-option="dark"]').element as HTMLInputElement).checked).toBe(true);
  });

  it("émet le choix", async () => {
    const w = mount(UiThemeSwitch, { props: { legend: "Thème", labels, modelValue: "system" } });
    await w.get('[data-option="light"]').setValue(true);
    expect(w.emitted("update:modelValue")?.[0]).toEqual(["light"]);
  });
});
