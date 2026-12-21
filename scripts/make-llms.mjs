/**
 * Assemble `llms-full.txt` à partir de la documentation qui existe déjà.
 *
 * Généré et non écrit : c'est le même texte que `docs/`, et une seconde copie tenue à
 * la main est une copie qui dérive. `pnpm validate` le régénère et échoue si le fichier
 * versionné est périmé — les deux ne peuvent donc pas se contredire.
 *
 * Anglais seulement. Les chapitres français disent la même chose, et doubler le fichier
 * dépenserait le contexte d'un lecteur en traduction plutôt qu'en sujet.
 *
 * CE FICHIER EST PARTAGÉ À L'IDENTIQUE par map3D, panels et AI Desktop Studio. La liste des
 * chapitres vit dans `repo.config.json`, jamais ici.
 *
 *   node scripts/make-llms.mjs [--check]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const { repo, llms: config } = JSON.parse(readFileSync(resolve(root, 'repo.config.json'), 'utf8'))
const read = (name) => readFileSync(resolve(root, name), 'utf8').trim()

/** Dans l'ordre de lecture : ce que c'est, comment s'en servir, comment ça marche dedans. */
const PARTS = config.parts

/** Les liens entre langues et les flèches « retour au sommaire » ne veulent rien dire à plat. */
function sansNavigation(texte) {
  return texte
    .split('\n')
    .filter((ligne) => !/^🇫🇷 \[|^🇬🇧 \[/.test(ligne.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/* Un lien relatif désigne un fichier du dépôt. Le fichier à plat est servi à la racine du site, où
   ce chemin ne mène nulle part : 60 liens y répondaient 404 le 21/12/2026, 8 images et 52 documents.
   Chaque lien relatif devient une adresse GitHub — la page du document, ou les octets d'une image. */
const PAGE = `https://github.com/${repo}/blob/main/`
const OCTETS = `https://raw.githubusercontent.com/${repo}/main/`
const LIEN = /(\]\(|\b(?:src|href)=")([^)\s"]+)/g
const RELATIF = /^(?![a-z][a-z0-9+.-]*:|\/|#)/i
const IMAGE = /\.(?:png|jpe?g|webp|gif|svg|avif)(?:[?#]|$)/i
function liensAbsolus(texte, fichier) {
  const dossier = posix.dirname(fichier)
  return texte.replace(LIEN, (tout, avant, cible) =>
    RELATIF.test(cible)
      ? `${avant}${IMAGE.test(cible) ? OCTETS : PAGE}${posix.join(dossier, cible)}`
      : tout,
  )
}

const corps = PARTS.map(([fichier, titre]) => {
  const texte = liensAbsolus(sansNavigation(read(fichier)), fichier)
  if (titre === null) return texte
  return `\n\n${'='.repeat(78)}\n${titre}\n${'='.repeat(78)}\n\n${texte}`
}).join('')

const attendu = `${corps}\n`
const cible = resolve(root, 'llms-full.txt')

if (process.argv.includes('--check')) {
  let tenu = ''
  try {
    tenu = readFileSync(cible, 'utf8')
  } catch {
    // Pas encore écrit ; l'écart ci-dessous le signale.
  }

  if (tenu !== attendu) {
    console.error('llms-full.txt est périmé. Lancer `pnpm llms` et versionner le résultat.')
    process.exit(1)
  }

  console.log('llms-full.txt est à jour.')
} else {
  writeFileSync(cible, attendu)
  console.log(`llms-full.txt écrit — ${attendu.split('\n').length} lignes depuis ${PARTS.length} fichiers.`)
}
