/** Where reports, verification requests and everything else reach the people running Patinaa. */
export const CONTACT = {
  email: "burakeren844@gmail.com",
  x: "mezonquark47",
  xUrl: "https://x.com/mezonquark47",
};

/** Patinaa's source code, public. */
export const SOURCE_URL = "https://github.com/MezonQuark47/patinaa";

export const mailto = (subject: string, body: string) =>
  `mailto:${CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
