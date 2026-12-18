# Mettre NOCTRA en ligne sur un VPS

Exemple pour Debian ou Ubuntu. Il faut un nom de domaine (ou sous-domaine) dont l’enregistrement DNS pointe vers le VPS, par exemple `espace.exemple.ch`. Sans HTTPS, ne mettez pas l’application en ligne : les mots de passe circuleraient en clair.

Si le serveur héberge déjà d’autres sites, gardez votre proxy actuel et ajoutez seulement le bloc correspondant.

## 1. Préparer

Installez Node.js 22 LTS (dépôt officiel ou NodeSource) et Caddy, puis :

```bash
sudo useradd --system --home /opt/noctra --shell /usr/sbin/nologin noctra
sudo mkdir -p /opt/noctra /var/lib/noctra
# copiez le contenu de l'archive dans /opt/noctra, puis :
sudo chown -R noctra:noctra /opt/noctra /var/lib/noctra
sudo chmod 750 /var/lib/noctra
cd /opt/noctra
sudo -u noctra HOME=/opt/noctra npm ci
sudo -u noctra HOME=/opt/noctra npm run build
```

## 2. Configurer

```bash
sudo cp .env.example /etc/noctra.env
sudo chmod 600 /etc/noctra.env
sudo nano /etc/noctra.env      # renseigner ADMIN_EMAIL (votre adresse)
```

`/etc/systemd/system/noctra.service` :

```ini
[Unit]
Description=NOCTRA
After=network.target

[Service]
User=noctra
WorkingDirectory=/opt/noctra
EnvironmentFile=/etc/noctra.env
ExecStart=/usr/bin/node dist/server/index.js
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/noctra
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`/etc/caddy/Caddyfile` (le certificat HTTPS est automatique) :

```
espace.exemple.ch {
    reverse_proxy 127.0.0.1:3001
}
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now noctra
sudo systemctl reload caddy
sudo journalctl -u noctra -n 20     # mot de passe provisoire du premier compte
```

## 3. Créer les comptes des membres

Ajoutez les adresses e-mail dans `noctra-membres.json` (les dix prénoms et leurs responsabilités y sont déjà). Pour vous-même, mettez la **même adresse** que `ADMIN_EMAIL` : votre compte existant sera complété au lieu d’être créé en double. Puis :

```bash
cd /opt/noctra
sudo -u noctra env HOME=/opt/noctra DATA_DIR=/var/lib/noctra npm run members -- noctra-membres.json
```

Chaque compte créé affiche un mot de passe provisoire : transmettez-le à la bonne personne uniquement (en message privé, pas sur le groupe). À la première connexion, un bandeau invite chacun à choisir son propre mot de passe. Vous pouvez aussi ajouter les membres un par un depuis la page **Équipe**.

## 4. Sauvegardes

Les sauvegardes quotidiennes sont dans `/var/lib/noctra/backups`. **Elles sont sur le même disque que l’application** : si le VPS est perdu, elles le sont aussi. Copiez-les régulièrement ailleurs, par exemple depuis votre ordinateur :

```bash
rsync -av utilisateur@serveur:/var/lib/noctra/backups/ ./sauvegardes-noctra/
```

(avec un compte autorisé à lire ce dossier). Ces fichiers contiennent les messages privés : gardez-les pour vous.

Restaurer :

```bash
sudo systemctl stop noctra
cd /opt/noctra
sudo -u noctra env HOME=/opt/noctra DATA_DIR=/var/lib/noctra npm run restore -- /var/lib/noctra/backups/FICHIER.zip
sudo systemctl start noctra
```

## 5. Mettre à jour

Faites d’abord `npm run backup` (mêmes variables que ci-dessus), remplacez le code dans `/opt/noctra` sans toucher à `/var/lib/noctra`, puis `npm ci`, `npm run build` et `sudo systemctl restart noctra`. La base est migrée automatiquement au démarrage.
