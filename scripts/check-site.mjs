/**
 * Contrôle les règles que les trois vitrines doivent tenir ENSEMBLE.
 *
 * Écrit après coup, parce que les écarts se trouvaient à l'œil, un par un, et toujours
 * par quelqu'un d'autre : une ancre qui ne visait aucune section, deux liens du même nom
 * menant ailleurs l'un de l'autre, un libellé différent d'un dépôt à l'autre pour le même
 * lien. Chacun était évident une fois montré, et invisible tant qu'aucune machine ne le
 * cherchait.
 *
 * Il BÂTIT le site dans un dossier temporaire et lit CE QUE LE BUILD PRODUIT, jamais une
 * reconstruction qui lui ressemble : la précédente inlinait le partiel elle-même, validait donc
 * des clés que le build ne remplissait pas, et restait verte pendant que les 15 pages publiaient
 * 141 marqueurs en clair chacune, 121 distincts (mesuré le 04/09). Le build est du Node pur — 0,10 s.
 *
 * CE FICHIER EST PARTAGÉ À L'IDENTIQUE par map3D, panels et AI Desktop Studio. Les règles valent
 * pour les trois ; ce qui est propre à un dépôt vient de `repo.config.json`.
 *
 *   node scripts/check-site.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const SITE = join(ROOT, 'site')

const repo = JSON.parse(await readFile(join(ROOT, 'repo.config.json'), 'utf8'))
const DEFAUT = repo.site.defaultLang ?? 'en'

const langues = []
for (const f of (await readdir(join(SITE, 'i18n'))).filter((n) => n.endsWith('.json')).sort()) {
  langues.push(JSON.parse(await readFile(join(SITE, 'i18n', f), 'utf8')))
}

/* Un build qui refuse de rendre est déjà le verdict : il nomme la clé absente, ce qu'aucune
   relecture du gabarit ne saurait faire aussi précisément. */
const sortie = await mkdtemp(join(tmpdir(), 'vitrine-'))
try {
  execFileSync(process.execPath, [join(SITE, 'build.mjs'), sortie], { stdio: 'pipe' })
} catch (erreur) {
  console.error('Contrôle de la vitrine en échec — le build ne rend pas :\n')
  console.error(String(erreur.stderr || erreur.message).trim())
  await rm(sortie, { recursive: true, force: true })
  process.exit(1)
}

const cheminDe = (lang) => (lang === DEFAUT ? '' : `${lang}/`)
const pages = []
const erreurs = []
for (const l of langues) {
  const chemin = join(sortie, cheminDe(l.meta.lang), 'index.html')
  pages.push({ lang: l.meta.lang, html: await readFile(chemin, 'utf8') })
  const erreur = join(sortie, cheminDe(l.meta.lang), '404.html')
  if (existsSync(erreur)) erreurs.push({ lang: l.meta.lang, html: await readFile(erreur, 'utf8') })
}
// Ce que le build écrit à la racine du site, lu avant d'effacer la sortie.
const lireSiPresent = async (nom) => (existsSync(join(sortie, nom)) ? readFile(join(sortie, nom), 'utf8') : null)
const sitemap = await lireSiPresent('sitemap.xml')
const publies = new Set(await readdir(sortie))
await rm(sortie, { recursive: true, force: true })

const nu = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()

const griefs = []

/* ------------------------------------------------------------------ les liens */
/* La page LUE est celle que le build a rendue, en entier : un lien peut vivre dans un
   dictionnaire — les mentions légales en portent plusieurs — et ne jamais apparaître
   dans le gabarit. Ne lire que celui-ci laisserait ces liens hors du contrôle. */
const page = pages.find((p) => p.lang === DEFAUT).html
const liens = [...page.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a\s*>/g)].map((m) => ({
  href: m[1],
  texte: nu(m[2]),
}))

/* Un libellé, une destination. Deux liens qui disent le même mot et mènent ailleurs sont
   une énigme pour le lecteur — c'est arrivé avec « GitHub », qui désignait à la fois le
   dépôt et un profil. */
const parLibelle = new Map()
for (const { href, texte } of liens) {
  if (!texte) continue
  if (!parLibelle.has(texte)) parLibelle.set(texte, new Set())
  parLibelle.get(texte).add(href)
}
for (const [texte, cibles] of parLibelle) {
  if (cibles.size > 1) {
    griefs.push(`« ${texte} » mène à ${cibles.size} endroits différents :\n      ${[...cibles].join('\n      ')}`)
  }
}

/* Le dépôt s'appelle « GitHub » et mène au dépôt de CE projet, sur les trois vitrines. */
const DEPOT = `https://github.com/${repo.repo}`
const versDepot = liens.filter((l) => l.href === DEPOT || l.href === `${DEPOT}/`)
if (versDepot.length === 0) {
  griefs.push(`aucun lien vers le dépôt (${DEPOT}).`)
} else if (!versDepot.some((l) => l.texte === 'GitHub')) {
  griefs.push(`le lien vers le dépôt ne s'appelle pas « GitHub » mais « ${versDepot[0].texte} ».`)
}

/* Chaque destination partagée porte UN nom, et le même sur les trois. C'est l'inverse de
   la règle précédente, et l'angle mort qu'elle laissait : « Source » et « GitHub » ont
   désigné le même dépôt, sur deux vitrines puis à deux endroits d'une seule. Ne sont visées
   que les destinations NOMMÉES ici — un lien au fil d'une phrase porte les mots de la
   phrase, et ce n'est pas un défaut. */
for (const [cible, attendu] of [
  [DEPOT, 'GitHub'],
  ['https://github.com/pasquelin', '@pasquelin'],
]) {
  const vers = liens.filter((l) => l.href.replace(/\/$/, '') === cible)
  const noms = [...new Set(vers.map((l) => l.texte))].filter((n) => n !== '')
  const fautifs = noms.filter((n) => n !== attendu)
  if (fautifs.length > 0) {
    griefs.push(`${cible} est appelé « ${fautifs.join(' », « ')} » ; le nom retenu est « ${attendu} ».`)
  }
  // UN lien, pas deux : répété dans la barre ET le pied, il double sans rien ajouter, et
  // c'est par là que les libellés divergent.
  if (vers.length > 1) {
    griefs.push(`${cible} est lié ${vers.length} fois ; un seul lien par vitrine.`)
  }
}

/* Ce que chaque vitrine doit offrir, où qu'elle le range. */
for (const [quoi, motif] of [
  ['le changelog', /\/CHANGELOG\.md/],
  ['la licence', /\/LICENSE(\b|$)/],
  ['la documentation', /\/docs\//],
  ['les mentions tierces', /THIRD-PARTY-NOTICES\.md/],
]) {
  if (!liens.some((l) => motif.test(l.href))) griefs.push(`aucun lien vers ${quoi}.`)
}

/* Des conditions d'utilisation là où la licence en appelle : PolyForm est restrictive, et
   un EULA y précise ce qu'elle laisse ouvert pour le paquet distribué. Sous MIT il serait
   inopérant — la licence accorde déjà tout, irrévocablement — et le lecteur y verrait des
   restrictions qui ne s'appliquent pas. La condition se lit donc sur la licence, elle ne se
   déclare pas par dépôt. */
if (repo.licences.expected !== 'MIT' && !liens.some((l) => /EULA\.md/.test(l.href))) {
  griefs.push(`aucun lien vers les conditions d'utilisation (licence ${repo.licences.expected}).`)
}

/* ------------------------------------------------------------ le contact */
/* Une adresse écrite en clair sur une page publique est moissonnée par les robots dans
   la journée. Le contact passe par LinkedIn, sur les trois vitrines : joignable, et sans
   rien laisser d'automatiquement exploitable. */
const enClair = [...page.matchAll(/mailto:[^"'\s>]+|[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi)].map((m) => m[0])
if (enClair.length > 0) {
  griefs.push(`adresse en clair sur la page : ${[...new Set(enClair)].join(', ')}.`)
}
/* Le contact est LE MÊME sur les trois vitrines, et cette liste vit ICI plutôt que dans
   `repo.config.json` : mise en config, chaque dépôt pourrait la sienne, et c'est
   exactement l'écart qu'on ferme. Un lien de profil ajouté sur une seule vitrine — un
   compte GitHub, un réseau de plus — la fait échouer, dans un sens comme dans l'autre. */
const CONTACT = ['https://www.linkedin.com/in/alban-pasquelin/', 'https://github.com/pasquelin']

const estPersonnel = (href) => /linkedin\.com|mailto:|^https:\/\/github\.com\/[\w-]+\/?$/i.test(href)
const contactTrouve = [...new Set(liens.map((l) => l.href).filter(estPersonnel))].sort()
const contactAttendu = [...CONTACT].sort()
if (contactTrouve.join('|') !== contactAttendu.join('|')) {
  const enTrop = contactTrouve.filter((h) => !contactAttendu.includes(h))
  const manquants = contactAttendu.filter((h) => !contactTrouve.includes(h))
  griefs.push(
    'le contact diffère de celui des deux autres vitrines :' +
      (manquants.length ? `\n      manquant : ${manquants.join(', ')}` : '') +
      (enTrop.length ? `\n      en trop : ${enTrop.join(', ')}` : ''),
  )
}

/* ------------------------------------------------------- les ancres internes */
/* Une ancre qui ne vise aucune section est un lien mort que rien ne signale : le
   navigateur ne bouge pas, et personne ne sait pourquoi. */
const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]))
for (const { href } of liens) {
  if (!href.startsWith('#') || href === '#') continue
  if (!ids.has(href.slice(1))) griefs.push(`l'ancre ${href} ne vise aucune section de la page.`)
}

/* ------------------------------------------------ les marqueurs non remplis */
/* Un `{{marqueur}}` resté dans une page PUBLIÉE, c'est le gabarit qui s'affiche au visiteur. Cette
   règle ne double pas la vérification de clés du moteur : elle attrape ce qu'aucune clé absente ne
   signale — un fragment injecté trop tard pour être balayé, ce qui est arrivé au partiel. Seule la
   syntaxe du moteur compte (`{{a.b}}`, `{{#each a}}`, `{{.q}}`, `{{/each}}`) : un exemple JSX montré
   sur la page, `style={{ height: '100vh' }}`, n'est pas un marqueur. */
const sansCommentaires = (html) => html.replace(/<!--[\s\S]*?-->/g, '')
const MARQUEUR = /\{\{(?:#each |\/)?\.?[\w.]+\}\}/g
for (const { lang, html } of pages) {
  const restants = [...new Set(sansCommentaires(html).match(MARQUEUR) ?? [])]
  if (restants.length > 0) {
    const extrait = restants.slice(0, 4).join(', ') + (restants.length > 4 ? ', …' : '')
    griefs.push(`« ${lang} » publie ${restants.length} marqueurs de gabarit en clair : ${extrait}`)
  }
}

/* ------------------------------------------------- les cibles dans le dépôt */
/* Un `blob/HEAD/<chemin>` n'était vérifié par personne : la destination existe, ou rend
   un 404 que seul un lecteur découvre. Trois précautions, chacune pour une panne réelle.
   On lit TOUTES les pages : un chemin juste dans une langue peut être mort dans les
   quatorze autres, ce qui est arrivé (07/09) — `manuel/20-piloter-de-l-exterieur.md`
   était codé en dur alors que l'anglais range le même texte sous
   `manual/20-driving-from-outside.md`. On interroge `HEAD` et non le disque : ce que
   GitHub sert est le COMMIT, donc un fichier créé et jamais indexé laisserait la porte
   verte et le site en 404 — et `git` distingue la casse là où APFS la replie. Et l'URL
   est ancrée sur le dépôt de CE projet : un lien vers un fichier tiers n'a pas à résoudre
   ici, cette vitrine partageant son contrôle avec deux autres. */
const echappe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const DANS_LE_DEPOT = new RegExp(`href="${echappe(DEPOT)}/(?:blob|tree)/HEAD/([^"#?]+)"`, 'g')
const cibles = new Map()
for (const p of pages) {
  for (const m of sansCommentaires(p.html).matchAll(DANS_LE_DEPOT)) {
    if (!cibles.has(m[1])) cibles.set(m[1], p.lang)
  }
}
for (const [chemin, lang] of [...cibles].sort()) {
  try {
    execFileSync('git', ['cat-file', '-e', `HEAD:${chemin}`], { cwd: ROOT, stdio: 'ignore' })
  } catch {
    griefs.push(`« ${chemin} » n'est pas dans HEAD, lié par la vitrine « ${lang} ».`)
  }
}

/* ------------------------------------------------------------ le référencement */
/* Ce qu'un moteur lit avant tout le reste, page par page : un titre que la page de résultats ne
   coupe pas, une description assez longue pour être reprise telle quelle, une adresse de partage
   qui est bien celle de la page, et des données structurées qui se lisent. Chacune de ces fautes
   passe inaperçue à l'œil : la page s'affiche pareil. */
const ADRESSE = repo.site.url
const texteDe = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim()
const balise = (html, motif) => html.match(motif)?.[1] ?? null
// Écritures où un caractère porte un mot ou presque : 160 signes y disent trois fois plus, les
// seuils pensés pour l'alphabet latin n'y ont pas de sens.
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/
for (const { lang, html } of pages) {
  const titre = balise(html, /<title>([^<]*)<\/title>/)
  const description = balise(html, /<meta name="description" content="([^"]*)"/)
  const canonique = balise(html, /<link rel="canonical" href="([^"]+)"/)
  const ogUrl = balise(html, /<meta property="og:url" content="([^"]+)"/)
  const titreLu = titre && texteDe(titre)
  if (!titre) griefs.push(`« ${lang} » n'a pas de <title>.`)
  else if ([...titreLu].length > 60) {
    griefs.push(`« ${lang} » : titre de ${[...titreLu].length} signes, 60 au plus — « ${titreLu} ».`)
  }
  if (!description) griefs.push(`« ${lang} » n'a pas de meta description.`)
  else if (!CJK.test(description)) {
    const n = [...texteDe(description)].length
    if (n < 70 || n > 160) griefs.push(`« ${lang} » : description de ${n} signes, attendu entre 70 et 160.`)
  }
  if (canonique !== `${ADRESSE}${cheminDe(lang)}`) {
    griefs.push(`« ${lang} » : l'adresse canonique est ${canonique}, attendu ${ADRESSE}${cheminDe(lang)}.`)
  }
  if (ogUrl !== canonique) griefs.push(`« ${lang} » : og:url (${ogUrl}) diffère de l'adresse canonique (${canonique}).`)
}
/* Une FAQPage déclare des questions que le lecteur doit trouver sur la page : une réponse visible
   seulement des moteurs est ce que Google sanctionne. Chaque question et chaque réponse du JSON-LD
   doivent donc se lire dans le texte de la page, scripts exclus. */
const visible = (html) =>
  texteDe(html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
for (const { lang, html, page } of [
  ...pages.map((p) => ({ ...p, page: 'index.html' })),
  ...erreurs.map((p) => ({ ...p, page: '404.html' })),
]) {
  let texte = null
  for (const [, bloc] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let graphe
    try {
      graphe = JSON.parse(bloc)
    } catch (erreur) {
      griefs.push(`« ${lang} » ${page} : JSON-LD illisible — ${erreur.message}`)
      continue
    }
    const questions = (graphe['@graph'] ?? [graphe])
      .filter((n) => [n['@type']].flat().includes('FAQPage'))
      .flatMap((n) => [n.mainEntity ?? []].flat())
    for (const q of questions) {
      texte ??= visible(html)
      for (const phrase of [q.name, q.acceptedAnswer?.text]) {
        if (phrase && !texte.includes(phrase.replace(/\s+/g, ' '))) {
          griefs.push(`« ${lang} » ${page} : la FAQPage déclare un texte absent de la page — « ${phrase.slice(0, 60)}… ».`)
        }
      }
    }
  }
}
if (!pages.every(({ html }) => html.includes('application/ld+json'))) {
  griefs.push('une page au moins ne déclare aucune donnée structurée (JSON-LD).')
}
if (repo.site.notFound && erreurs.length !== pages.length) {
  griefs.push(`${erreurs.length} pages 404 pour ${pages.length} langues.`)
}

/* Le sitemap date chaque adresse : sans <lastmod>, un moteur n'a aucune raison de revenir lire
   une page qu'il connaît déjà. */
if (!sitemap) griefs.push('aucun sitemap.xml dans la sortie.')
else {
  const urls = sitemap.match(/<url>[\s\S]*?<\/url>/g) ?? []
  if (urls.length !== pages.length) griefs.push(`le sitemap liste ${urls.length} adresses pour ${pages.length} langues.`)
  const sansDate = urls.filter((u) => !/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(u)).length
  if (sansDate) griefs.push(`${sansDate} adresses du sitemap sans <lastmod>.`)
  if (urls.some((u) => !u.includes('hreflang="x-default"'))) griefs.push('le sitemap omet le repli x-default.')
}

/* `llms.txt` à la racine du dépôt n'aide personne s'il n'est pas servi à la racine du site :
   c'est la seule adresse où les assistants IA le cherchent. */
for (const nom of ['llms.txt', 'llms-full.txt']) {
  if (existsSync(join(ROOT, nom)) && !publies.has(nom)) griefs.push(`${nom} existe dans le dépôt mais n'est pas publié à la racine du site.`)
}

/* --------------------------------------------------------------- les langues */
if (langues.length < 2) griefs.push(`une seule langue : la vitrine n'est pas traduite.`)
for (const l of langues) {
  if (!l.meta.flag) griefs.push(`le dictionnaire « ${l.meta.lang} » n'a pas de pavillon.`)
}

/* ------------------------------------------------------------------- verdict */
if (griefs.length > 0) {
  console.error('Contrôle de la vitrine en échec :\n')
  for (const grief of griefs) console.error(`  · ${grief}`)
  process.exit(1)
}

console.log(
  `Vitrine contrôlée sur sa sortie bâtie — ${pages.length} pages, ${liens.length} liens, ` +
    `${parLibelle.size} libellés distincts, ${ids.size} ancres, ${cibles.size} cibles dans le dépôt.`,
)
