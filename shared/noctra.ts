type Option = { value: string; label: string };
const list = (entries: [string, string][]): Option[] => entries.map(([value, label]) => ({ value, label }));
export const values = (options: Option[]) => options.map((o) => o.value) as [string, ...string[]];
export const labelOf = (options: Option[], value: string) => options.find((o) => o.value === value)?.label ?? value;

export const FICHE_CATEGORIES = list([['artiste', 'Artiste / DJ'], ['agent', 'Agent / manager'], ['lieu', 'Lieu / salle'], ['prestataire', 'Prestataire'], ['partenaire', 'Partenaire'], ['sponsor', 'Sponsor'], ['autre', 'Autre contact']]);
export const EXCHANGE_CHANNELS = list([['message', 'Message'], ['appel', 'Appel'], ['email', 'E-mail'], ['rencontre', 'En vrai'], ['autre', 'Autre']]);
export const LINK_ROLES = list([['artiste', 'Artiste / DJ'], ['agent', 'Agent / manager'], ['prestataire', 'Prestataire'], ['partenaire', 'Partenaire'], ['sponsor', 'Sponsor'], ['autre', 'Contact utile']]);
export const LINK_STATUSES = list([['envisage', 'On y pense'], ['contacte', 'Contacté'], ['confirme', 'Confirmé'], ['refuse', 'Pas dispo']]);
export const TASK_DOMAINS = list([['general', 'Général'], ['programmation', 'Programmation'], ['communication', 'Réseaux & com'], ['photo_video', 'Photo & vidéo'], ['logistique', 'Logistique & lieux'], ['merch', 'Merch'], ['finances', 'Finances']]);
export const SOCIAL_NETWORKS = list([['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['facebook', 'Facebook'], ['soundcloud', 'SoundCloud'], ['autre', 'Autre']]);
export const PUBLICATION_STATUSES = list([['a_preparer', 'À préparer'], ['pret', 'Prêt'], ['publie', 'Publié']]);
export const IDEA_CATEGORIES = list([['soiree', 'Soirée'], ['concept', 'Concept'], ['collaboration', 'Collaboration'], ['projet', 'Projet'], ['autre', 'Autre']]);
export const IDEA_STATUSES = list([['proposee', 'Proposée'], ['a_creuser', 'À creuser'], ['retenue', 'Retenue'], ['realisee', 'Devenue événement'], ['ecartee', 'Mise de côté']]);
