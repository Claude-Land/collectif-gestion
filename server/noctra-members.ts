export type NoctraMember = {
  firstName: string;
  title: string;
  responsibilities: { label: string; isSupport: boolean }[];
};

const member = (firstName: string, title: string, main: string[], support: string[] = []): NoctraMember => ({
  firstName,
  title,
  responsibilities: [
    ...main.map((label) => ({ label, isSupport: false })),
    ...support.map((label) => ({ label, isSupport: true })),
  ],
});

/** Les dix membres, d’après la répartition communiquée par le collectif. */
export const NOCTRA_MEMBERS: NoctraMember[] = [
  member('Julien', 'Supervision', ['Touche à tout']),
  member('Jade', 'Supervision', ['Touche à tout']),
  member('Jelko', 'Photo & vidéo', ['Photo', 'Vidéo']),
  member('Marine', 'Réseaux & com', ['Réseaux', 'Com'], ['Photo / vidéo']),
  member('Hugo', 'Merch', ['Merch'], ['Recherche d’artistes']),
  member('Thibaut', 'Merch & booking', ['Merch', 'Booking']),
  member('Soso', 'Booking DJ', ['Booking', 'Recherche DJ']),
  member('Abdi', 'Logistique & lieux', ['Logistique', 'Lieux'], ['Photo']),
  member('Esteban', '', []),
  member('Léo', '', []),
];
