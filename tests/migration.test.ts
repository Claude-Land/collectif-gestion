import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../server/schema';

describe('Reprise d’une base existante', () => {
  it('transforme lieux, prestataires et contacts en fiches sans rien supprimer', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(MIGRATIONS[0].sql);
    const t = '2026-01-01T00:00:00.000Z';
    db.prepare("INSERT INTO venues (name, address, capacity, contact_name, notes, created_at, updated_at) VALUES ('Salle A', 'Rue 1', 200, 'Alex', 'Note', ?, ?)").run(t, t);
    db.prepare("INSERT INTO providers (name, service, created_at, updated_at) VALUES ('Son B', 'Son', ?, ?)").run(t, t);
    db.prepare("INSERT INTO contacts (name, organization, created_at, updated_at) VALUES ('Sam', 'Orga', ?, ?)").run(t, t);
    db.prepare("INSERT INTO events (name, venue_id, start_at, end_at, created_at, updated_at) VALUES ('Soirée', 1, ?, ?, ?, ?)").run(t, t, t, t);
    db.exec(MIGRATIONS[1].sql);
    const fiches = db.prepare('SELECT id, name, categories, notes FROM fiches ORDER BY id').all() as any[];
    expect(fiches.map((f) => f.name)).toEqual(['Salle A', 'Son B', 'Sam']);
    expect(fiches[0].notes).toContain('Contact : Alex');
    expect((db.prepare('SELECT place_id FROM events').get() as any).place_id).toBe(fiches[0].id);
    expect((db.prepare('SELECT COUNT(*) AS c FROM venues').get() as any).c).toBe(1);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    db.close();
  });
});
