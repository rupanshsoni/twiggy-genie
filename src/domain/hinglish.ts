/** Hinglish taste words and their English meaning. People type them to Genie, and assistants copy them into a search. */
const HINGLISH: Array<[RegExp, string]> = [
  [/\bkam (teekha|tikha|spicy|mirchi)\b/g, "less spicy"],
  [/\b(teekha|tikha|teekhi|tikhi|chatpata|chatpati|mirchi wala)\b/g, "spicy"],
  [/\b(meetha|mithai|mitha)\b/g, "dessert"],
  [/\b(sasta|saste|sasti)\b/g, "cheap"],
  [/\b(jaldi|turant)\b/g, "quick"],
  [/\b(halka|halki)\b/g, "light"],
  [/\bshakahari\b/g, "vegetarian"],
  [/\b(murg|murgh|murgi)\b/g, "chicken"],
  [/\b(chawal)\b/g, "rice"],
];
export const fromHinglish = (text: string) => HINGLISH.reduce((t, [from, to]) => t.replace(from, to), text.toLowerCase());

/** Words such as "kuch" (some) that say nothing about the food itself. */
export const HINGLISH_GLUE = "kuch kuchh koi ek mujhe mera meri hume humein ke ki ka se kam andar tak aur bhai yaar chahiye chaiye khana khilao khilado mangwa mangao mangwao bhej bhejo dedo dena wala wali".split(" ");
