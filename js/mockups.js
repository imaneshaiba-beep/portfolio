// Device mock-ups that stand in for the Sanity cover of some quests (binder and detail page).
const MOCKUPS = {
  rise: "Rise Art on a laptop: the dark gallery of Japanese prints tinted violet and blue",
  gesture: "Gesture Lab on a laptop: a glossy iridescent 3D shape on a white page",
  tactus: "Tactus on a tablet with a keyboard: the word Tactus in white on black",
  memory: "Horizontal Memory on a phone: a black and white photo with its date and caption",
};
// images are cached for a year: bump the version when a mock-up is replaced
const VERSION = 3;

/** @returns {{src: string, alt: string} | null} the mock-up of a quest, found from its slug */
export function mockupFor(slug = "") {
  const key = Object.keys(MOCKUPS).find((name) => slug.toLowerCase().includes(name));
  return key ? { src: `assets/img/quests/preview-${key}-mockup.jpg?v=${VERSION}`, alt: MOCKUPS[key] } : null;
}
