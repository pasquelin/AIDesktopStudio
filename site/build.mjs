#!/usr/bin/env node
/*
 * Rend la vitrine, une fois par langue, depuis le gabarit unique `site/template.html`
 * et les dictionnaires de `site/i18n/`.
 *
 * Un seul gabarit et non un fichier HTML par langue : en markdown la duplication se
 * relit (c'est le choix de `docs/`), en HTML elle dérive — une balise corrigée d'un
 * côté et oubliée de l'autre ne se voit pas. Ici la structure est commune par
 * construction, et ajouter une langue = déposer un JSON.
 *
 * Sortie : la langue par défaut à la racine, les autres dans leur dossier ISO 639-1,
 * comme `docs/fr` <-> `docs/en`.
 *
 *   node site/build.mjs <dossier-de-sortie> [--site=https://hôte/chemin/]
 *
 * CE FICHIER EST PARTAGÉ À L'IDENTIQUE par map3D, panels et AI Desktop Studio. Ce qui change
 * d'un dépôt à l'autre vit dans `repo.config.json`, jamais ici : une correction faite
 * dans un dépôt doit pouvoir être recopiée telle quelle dans les deux autres.
 *
 * Node pur, zéro dépendance : cette page ne doit jamais avoir besoin d'un `install`.
 */
import { readFile, readdir, writeFile, mkdir, cp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

/*
 * Tout ce qui distingue un dépôt d'un autre : nom, dépôt GitHub, URL publiée, langue
 * par défaut, fiche de données structurées, fichiers à copier tels quels. Le moteur
 * n'en sait rien d'autre. Même fichier pour les trois outils partagés — un dépôt n'a
 * qu'un seul endroit à relire quand quelque chose change.
 */
const repo = JSON.parse(await readFile(join(ROOT, 'repo.config.json'), 'utf8'))
const config = repo.site
const DEFAULT_LANG = config.defaultLang ?? 'en'

const [outArg, ...flags] = process.argv.slice(2)
const out = resolve(process.cwd(), outArg ?? '_site')
const site = flags.find((f) => f.startsWith('--site='))?.slice('--site='.length) ?? config.url

/** Échappe ce qui part dans un attribut HTML — les libellés y côtoient des guillemets. */
const attr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** `a.b.c` -> valeur, ou `undefined` si le chemin ne mène nulle part. */
const lookup = (dict, path) => path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), dict)

const locales = []
for (const file of (await readdir(join(HERE, 'i18n'))).filter((f) => f.endsWith('.json')).sort()) {
  locales.push(JSON.parse(await readFile(join(HERE, 'i18n', file), 'utf8')))
}
if (!locales.some((l) => l.meta.lang === DEFAULT_LANG)) {
  throw new Error(`Aucun dictionnaire pour la langue par défaut « ${DEFAULT_LANG} »`)
}

/* Parité des dictionnaires : une clé traduite d'un seul côté est une régression, pas
   une variante. On échoue au build plutôt que de publier un `{{...}}` visible. */
const keysOf = (node, prefix = '') =>
  Object.entries(node).flatMap(([key, value]) =>
    value && typeof value === 'object' ? keysOf(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  )
const reference = locales.find((l) => l.meta.lang === DEFAULT_LANG)
// `meta` décrit la LANGUE (code, nom natif, sens de lecture) et non le contenu : une
// entrée `dir` présente sur le seul arabe n'est pas un désaccord de traduction.
const traduisible = (k) => !k.startsWith('meta.')
const referenceKeys = keysOf(reference).filter(traduisible)
for (const locale of locales) {
  const missing = referenceKeys.filter((k) => lookup(locale, k) === undefined)
  const extra = keysOf(locale).filter((k) => traduisible(k) && !referenceKeys.includes(k))
  if (missing.length || extra.length) {
    throw new Error(
      `Dictionnaire « ${locale.meta.lang} » désaccordé avec « ${DEFAULT_LANG} » :` +
        (missing.length ? `\n  manquantes : ${missing.join(', ')}` : '') +
        (extra.length ? `\n  en trop : ${extra.join(', ')}` : ''),
    )
  }
}

/* Les partiels sont inlinés AVANT la passe de valeurs : `String.replace` ne re-balaie jamais son
   remplacement, donc un partiel passé comme VALEUR publiait ses marqueurs en clair — 141 par page,
   121 distincts, dans les 15 langues (04/09). La forme fonction neutralise les `$&` du HTML injecté. */
const PARTIALS = join(HERE, 'partials')
const partials = []
for (const file of existsSync(PARTIALS) ? await readdir(PARTIALS) : []) {
  if (!file.endsWith('.html')) continue
  partials.push([`{{${file.slice(0, -'.html'.length)}}}`, await readFile(join(PARTIALS, file), 'utf8')])
}
const inline = (source) => partials.reduce((html, [marker, partial]) => html.replaceAll(marker, () => partial), source)
const template = inline(await readFile(join(HERE, 'template.html'), 'utf8'))
const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))

/** Chemin public d'une langue, relatif à la racine du site. */
const pathOf = (lang) => (lang === DEFAULT_LANG ? '' : `${lang}/`)
/** Les versions de chaque page déclarées aux moteurs : chaque langue, plus le repli x-default. */
const HREFLANGS = [...locales.map((l) => [l.meta.lang, `${site}${pathOf(l.meta.lang)}`]), ['x-default', site]]
/* Racine publiée en chemin ABSOLU (`/` en production) : la page 404 est servie à n'importe
   quelle adresse, ses liens ne peuvent donc pas être relatifs. */
const BASE = new URL(site).pathname

/* La version annoncée aux moteurs est celle qu'on TÉLÉCHARGE : le manifeste écrit par la chaîne
   de publication s'il existe, sinon celle du dépôt. */
let softwareVersion = version
if (config.releaseManifest && existsSync(join(HERE, config.releaseManifest))) {
  const { tag } = JSON.parse(await readFile(join(HERE, config.releaseManifest), 'utf8'))
  if (tag) softwareVersion = String(tag).replace(/^v/, '')
}

/* Date du dernier changement RÉEL d'une langue, d'après git : son dictionnaire, ou ce qui est
   commun à toutes (gabarit, partiels, assets). La date du build mentirait — chaque déploiement
   rajeunirait toutes les pages. Sans historique (archive), aujourd'hui ; un clone superficiel ne
   connaît que son dernier commit et en donnerait la date partout : la publication prend tout
   l'historique (`fetch-depth: 0` dans pages.yml). */
const today = new Date().toISOString().slice(0, 10)
const gitLog = (...args) => {
  try {
    return execFileSync('git', ['log', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024, // tout l'historique des dictionnaires, pas 1 Mo
    })
  } catch {
    return ''
  }
}
const SITE_DIR = relative(ROOT, HERE)
// La version affichée vient de `package.json` : seuls ses commits qui la changent comptent, pas
// ceux qui touchent aux scripts ou aux dépendances.
const sharedDate =
  [
    gitLog('-1', '--format=%cs', '--', SITE_DIR, `:(exclude)${SITE_DIR}/i18n`),
    gitLog('-1', '--format=%cs', '-G"version":', '--', 'package.json'),
  ]
    .map((date) => date.trim())
    .filter(Boolean)
    .sort()
    .at(-1) ?? null
/* Un seul `git log` pour tous les dictionnaires, du plus récent au plus ancien : la première date
   vue pour un fichier est la sienne. Un appel par langue coûtait 0,36 s sur 1,1 s de build. */
const dictionaryDates = new Map()
let commitDate = null
for (const line of gitLog('--format=@%cs', '--name-only', '--', `${SITE_DIR}/i18n`).split('\n')) {
  if (line.startsWith('@')) commitDate = line.slice(1)
  else if (line && !dictionaryDates.has(posix.basename(line))) dictionaryDates.set(posix.basename(line), commitDate)
}
const modifiedOn = new Map(
  locales.map((l) => {
    const dates = [sharedDate, dictionaryDates.get(`${l.meta.lang}.json`)].filter(Boolean).sort()
    return [l.meta.lang, dates.at(-1) ?? today]
  }),
)

/** Texte d'un fragment de dictionnaire, sans balises ni entités : ce que lit un moteur dans le JSON-LD. */
const plain = (html) =>
  String(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim()
/** Les valeurs portent déjà leurs entités (`&amp;`) : on n'échappe que le guillemet qui fermerait l'attribut. */
const quoted = (value) => String(value).replace(/"/g, '&quot;')

/* L'auteur figure UNE fois dans le graphe, désigné ailleurs par son @id — le même que sur son
   site personnel, pour que les moteurs relient les deux. Sans `person` en config, son nom seul. */
const person = repo.person ? { '@type': 'Person', ...repo.person } : { '@type': 'Person', name: repo.author }
const personRef = person['@id'] ? { '@id': person['@id'] } : person
/* Les champs de la fiche qui désignent un fichier du site s'écrivent relatifs dans la config et
   partent absolus : un moteur ne résout pas un chemin relatif. */
const schema = { ...config.schema }
for (const field of ['screenshot', 'image']) {
  if (typeof schema[field] === 'string') schema[field] = new URL(schema[field], site).href
}
const ogImage = config.ogImage && { ...config.ogImage, url: new URL(config.ogImage.path, site).href }
const twitterCard = ogImage ? 'summary_large_image' : 'summary'
const WEBSITE_ID = `${site}#website`
const APP_ID = `${site}#app`
const REPOSITORY = `https://github.com/${repo.repo}`
/* Chaque type a ses propres noms pour le dépôt et la version : `codeRepository` et `version` pour du
   code source (map3D, panels), `softwareVersion` pour une application, dont le dépôt est un autre
   visage du même produit (`sameAs`). Un nom pris à l'autre type est ignoré des moteurs. */
const typed =
  config.schemaType === 'SoftwareSourceCode'
    ? { codeRepository: REPOSITORY, version: softwareVersion }
    : { softwareVersion, sameAs: [REPOSITORY] }

/* Données structurées : ce qui dit à un moteur à quoi il a affaire — une bibliothèque, une
   application — et pas à une page quelconque. Un seul graphe relie le site, la page dans sa
   langue, le produit et son auteur. Une FAQ du dictionnaire (`faq.items.<n>.q|a`) en fait aussi
   une FAQPage : les réponses visibles et les réponses déclarées sont le même texte. */
function structuredData(locale, url) {
  const { lang } = locale.meta
  const faq = Object.values(locale.faq?.items ?? {}).map(({ q, a }) => ({
    '@type': 'Question',
    name: plain(q),
    acceptedAnswer: { '@type': 'Answer', text: plain(a) },
  }))
  const page = {
    '@type': faq.length ? ['WebPage', 'FAQPage'] : 'WebPage',
    '@id': `${url}#webpage`,
    url,
    name: plain(locale.head.title),
    description: plain(locale.head.description),
    inLanguage: lang,
    isPartOf: { '@id': WEBSITE_ID },
    about: { '@id': APP_ID },
    dateModified: modifiedOn.get(lang),
    ...(ogImage && { primaryImageOfPage: { '@type': 'ImageObject', url: ogImage.url, width: ogImage.width, height: ogImage.height } }),
    ...(faq.length && { mainEntity: faq }),
  }
  const app = {
    '@type': config.schemaType,
    '@id': APP_ID,
    name: repo.name,
    description: plain(locale.head.description),
    url,
    ...typed,
    license: repo.license,
    author: personRef,
    copyrightHolder: personRef,
    ...schema,
  }
  const website = {
    '@type': 'WebSite',
    '@id': WEBSITE_ID,
    url: site,
    name: repo.name,
    inLanguage: locales.map((l) => l.meta.lang),
    publisher: personRef,
  }
  // `<` échappé : une chaîne `</script>` dans un texte fermerait le bloc avant la fin du JSON.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [website, page, app, person] }).replace(/</g, '\\u003c')
}

/* Aperçus de partage et consignes aux robots : générés ici plutôt qu'écrits dans le gabarit,
   parce que l'adresse, la locale et l'image changent avec la page et qu'une valeur en dur
   (og:url à la racine pour les quinze langues) ne se voit qu'une fois partagée. */
function seoHead(locale, url, ogAlternates) {
  const { head, meta } = locale
  const title = quoted(head.ogTitle ?? head.title)
  const description = quoted(head.ogDescription ?? head.description)
  const alt = head.ogImageAlt ? quoted(head.ogImageAlt) : null
  return [
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />',
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${quoted(repo.name)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:locale" content="${meta.ogLocale}" />`,
    ...ogAlternates,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    ...(ogImage
      ? [
          `<meta property="og:image" content="${ogImage.url}" />`,
          `<meta property="og:image:type" content="${ogImage.type}" />`,
          `<meta property="og:image:width" content="${ogImage.width}" />`,
          `<meta property="og:image:height" content="${ogImage.height}" />`,
          ...(alt ? [`<meta property="og:image:alt" content="${alt}" />`] : []),
        ]
      : []),
    `<meta name="twitter:card" content="${twitterCard}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    ...(ogImage ? [`<meta name="twitter:image" content="${ogImage.url}" />`] : []),
    ...(ogImage && alt ? [`<meta name="twitter:image:alt" content="${alt}" />`] : []),
  ].join('\n')
}

/* `{{#each faq.items}}…{{.q}}…{{/each}}` répète son corps pour chaque entrée du dictionnaire, dans
   l'ordre des clés : `{{.q}}` y devient `{{faq.items.<clé>.q}}`, rempli ensuite comme toute valeur.
   Une liste visible tirée des mêmes données que le JSON-LD ne peut pas en diverger. */
const EACH = /\{\{#each ([\w.]+)\}\}([\s\S]*?)\{\{\/each\}\}/g
function render(source, values, locale) {
  const missing = []
  const expanded = source.replace(EACH, (_, path, body) => {
    const list = lookup(locale, path)
    if (!list || typeof list !== 'object') {
      missing.push(path)
      return ''
    }
    return Object.keys(list)
      .map((key) => body.replace(/\{\{\.([\w.]+)\}\}/g, (__, field) => `{{${path}.${key}.${field}}}`))
      .join('')
  })
  const html = expanded.replace(/\{\{([\w.]+)\}\}/g, (_, key) => {
    const value = values[key] ?? lookup(locale, key)
    if (value === undefined) missing.push(key)
    // Les valeurs portent du balisage volontaire (<code>, <a>, <br />) : c'est notre
    // propre contenu, jamais une saisie extérieure.
    return value ?? ''
  })
  if (missing.length) {
    throw new Error(`Clés absentes du dictionnaire « ${locale.meta.lang} » : ${[...new Set(missing)].join(', ')}`)
  }
  return html
}

/* Les fichiers sont copiés AVANT le rendu des pages : l'empreinte d'une feuille ou d'un script
   se lit sur ce qui est publié. */
for (const asset of config.copy ?? []) {
  await cp(join(HERE, asset), join(out, asset), { recursive: true })
}
/* Ce qui vit à la racine du DÉPÔT et doit être servi à la racine du SITE : `llms.txt` et sa
   version longue, que les assistants IA cherchent à cette adresse et nulle part ailleurs. */
for (const file of config.fromRoot ?? []) {
  await cp(join(ROOT, file), join(out, file))
}
/* Les démos compilées entrent dans le site publié, sous le chemin qu'annoncent les liens
   de la vitrine. Chacune est bâtie par son propre bundler (`pnpm build:example`) : ce qui
   est décrit ici est seulement où sa sortie atterrit. Une démo non bâtie est signalée et
   non fatale — la vitrine se relit sans elle. */
for (const { from, to } of config.examples ?? []) {
  if (!existsSync(join(ROOT, from))) {
    console.warn(`  ⚠ ${from} absent — démo non compilée (\`pnpm build:example\`)`)
    continue
  }
  await mkdir(join(out, to), { recursive: true })
  await cp(join(ROOT, from), join(out, to), { recursive: true })
  console.log(`  ${to}/ — démo`)
}

/* Empreinte des feuilles et des scripts. Le serveur les garde un an (`immutable`) : sans elle, un
   visiteur revenu après un déploiement lit le nouveau HTML avec l'ancien style.css. Elle descend
   dans les `import` relatifs des modules publiés — sinon scene.js changerait d'adresse et pas
   mascot.js qu'il importe, resté en cache — donc l'empreinte d'un module couvre ses dépendances. */
const SCRIPT = /\.m?js$/
const IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.\.?\/[^'"?#]+\.m?js)\2/g
const fingerprints = new Map()
async function fingerprint(file) {
  if (fingerprints.has(file)) return fingerprints.get(file)
  fingerprints.set(file, null) // un cycle d'imports s'arrête ici au lieu de boucler
  let content = await readFile(file)
  if (SCRIPT.test(file)) {
    const source = content.toString('utf8')
    const versions = new Map()
    for (const [, , , path] of source.matchAll(IMPORT)) {
      const target = join(dirname(file), path)
      const hash = existsSync(target) ? await fingerprint(target) : null
      if (hash) versions.set(path, hash)
    }
    const rewritten = source.replace(IMPORT, (whole, before, quote, path) =>
      versions.has(path) ? `${before}${quote}${path}?v=${versions.get(path)}${quote}` : whole,
    )
    if (rewritten !== source) {
      await writeFile(file, rewritten)
      content = Buffer.from(rewritten)
    }
  }
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10)
  fingerprints.set(file, hash)
  return hash
}
/** Les modules d'un dossier, chemins relatifs en `/`, pour les préfixes d'une importmap. Lus une
    fois par dossier : chaque page de chaque langue porte la même importmap. */
const folderModules = new Map()
function modulesIn(folder) {
  if (!folderModules.has(folder)) folderModules.set(folder, listModules(folder))
  return folderModules.get(folder)
}
async function listModules(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && SCRIPT.test(entry.name))
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(/[\\/]/).join('/'))
    .sort()
}

/* L'importmap porte aussi des modules publiés (three.module.js et ses addons) : même cache d'un an,
   même empreinte. Une entrée-fichier la reçoit directement. Un préfixe (`three/addons/`) ne peut
   pas porter d'empreinte : chacun de ses modules reçoit sa propre entrée, que le navigateur
   préfère au préfixe, lequel reste en repli pour le reste. */
const IMPORTMAP = /(<script type="importmap">)([\s\S]*?)(<\/script>)/g
async function versionedImportMap(json, fileOf) {
  const map = JSON.parse(json)
  const imports = { ...map.imports }
  for (const [specifier, target] of Object.entries(map.imports ?? {})) {
    if (/^[a-z]+:|^\/\/|[?#]/i.test(target)) continue
    const file = fileOf(target)
    if (!existsSync(file)) continue
    if (!target.endsWith('/')) {
      if (SCRIPT.test(target)) imports[specifier] = `${target}?v=${await fingerprint(file)}`
      continue
    }
    for (const module of await modulesIn(file)) {
      imports[`${specifier}${module}`] ??= `${target}${module}?v=${await fingerprint(join(file, module))}`
    }
  }
  return JSON.stringify({ ...map, imports })
}

/** Ajoute `?v=<empreinte>` aux feuilles et scripts LOCAUX d'une page écrite dans `out/<dir>`. */
const REF = /(\s(?:href|src)=")([^"?#:]+\.(?:css|m?js))"/g
async function versioned(html, dir) {
  const fileOf = (path) => (path.startsWith('/') ? join(out, posix.relative(BASE, path)) : join(out, dir, path))
  const maps = new Map()
  for (const [, , json] of html.matchAll(IMPORTMAP)) maps.set(json, await versionedImportMap(json, fileOf))
  const versions = new Map()
  for (const [, , path] of html.matchAll(REF)) {
    if (existsSync(fileOf(path))) versions.set(path, await fingerprint(fileOf(path)))
  }
  return html
    .replace(IMPORTMAP, (_, open, json, close) => `${open}\n${maps.get(json)}\n${close}`)
    .replace(REF, (whole, before, path) => (versions.get(path) ? `${before}${path}?v=${versions.get(path)}"` : whole))
}

const notFound = config.notFound && inline(await readFile(join(HERE, config.notFound), 'utf8'))
for (const locale of locales) {
  const { lang } = locale.meta
  const dir = pathOf(lang)
  const url = `${site}${dir}`

  const alternates = [
    ...HREFLANGS.map(([hreflang, href]) => `<link rel="alternate" hreflang="${hreflang}" href="${href}" />`),
    `<link rel="canonical" href="${url}" />`,
  ].join('\n    ')

  // Les liens du sélecteur restent RELATIFS là où les hreflang sont absolus : ils
  // doivent marcher servis depuis n'importe où (preview locale, fork, domaine custom),
  // alors que les hreflang exigent l'URL canonique.
  const root = dir ? '../' : ''
  // Le drapeau suit le `ogLocale` que le dictionnaire déclare déjà : un drapeau désigne un
  // PAYS et non une langue, et le faire découler de la locale évite d'en choisir un second
  // au jugé. Il est décoratif — `aria-hidden` — parce que le nom natif est juste à côté et
  // qu'un lecteur d'écran annoncerait « drapeau de la France » avant de lire « Français ».
  const pavillon = (l) =>
    l.meta.flag ? `<span class="langs__flag" aria-hidden="true">${l.meta.flag}</span>` : ''
  const langSwitch =
    `<details class="langs"><summary class="langs__current" title="${attr(locale.nav.languageLabel)}">` +
    `${pavillon(locale)}<span>${locale.meta.short}</span></summary>` +
    `<ul class="langs__menu" aria-label="${attr(locale.nav.languageLabel)}">` +
    locales
      .map((l) => {
        const courant = l.meta.lang === lang
        const contenu = `${pavillon(l)}<i lang="${l.meta.lang}">${l.meta.name}</i><b>${l.meta.short}</b>`
        return courant
          ? `<li><span class="langs__item" aria-current="true">${contenu}</span></li>`
          : `<li><a class="langs__item" href="${root}${pathOf(l.meta.lang)}" lang="${l.meta.lang}" hreflang="${l.meta.lang}">${contenu}</a></li>`
      })
      .join('') +
    '</ul></details>'

  const ogAlternates = locales
    .filter((l) => l.meta.lang !== lang)
    .map((l) => `<meta property="og:locale:alternate" content="${l.meta.ogLocale}" />`)

  const values = {
    lang,
    // `dir` vient du dictionnaire : c'est une propriété de la LANGUE, pas du gabarit.
    dir: locale.meta.dir ?? 'ltr',
    docs: locale.meta.docs,
    root,
    version,
    alternates,
    seo: seoHead(locale, url, ogAlternates),
    langSwitch,
    jsonld: structuredData(locale, url),
  }

  await mkdir(join(out, dir), { recursive: true })
  await writeFile(join(out, dir, 'index.html'), await versioned(render(template, values, locale), dir))
  console.log(`  ${dir || './'}index.html — ${locale.meta.name}`)

  /* La page d'erreur, une par langue, à côté de l'accueil de la langue. Ses liens partent de la
     racine absolue : le serveur la renvoie pour une adresse quelconque, à n'importe quelle
     profondeur. Brancher `/<langue>/404.html` sur les adresses de la langue est l'affaire du
     serveur, pas du dépôt. */
  if (notFound) {
    const html = render(notFound, { ...values, root: BASE, home: `${BASE}${dir}` }, locale)
    await writeFile(join(out, dir, '404.html'), await versioned(html, dir))
  }
}

// Ce qui est produit ailleurs — un décor bundlé, une démo, un manifeste écrit par la
// chaîne de publication — n'est pas versionné : sans lui la page s'affiche très bien, en
// moins riche. Le log le dit, plutôt que de laisser chercher un 404 dans la console. Le
// `pourquoi` vient de la config : ce fichier ne sait pas d'où chaque absent aurait dû venir.
for (const optional of config.optional ?? []) {
  const { path, hint } = typeof optional === 'string' ? { path: optional, hint: null } : optional
  if (!existsSync(join(out, path))) console.warn(`  ⚠ ${path} absent${hint ? ` — ${hint}` : ''}`)
}
// Sans ce fichier, Pages passe la sortie dans Jekyll et ignore tout nom en `_`.
await writeFile(join(out, '.nojekyll'), '')

/* Chaque adresse porte sa date de dernier changement et la liste complète de ses versions, repli
   x-default compris : le sitemap redit ce que disent les <link hreflang> de chaque page. */
const liens = HREFLANGS.map(([hreflang, href]) => `    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${href}"/>`)
const sitemap =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
  locales
    .map(
      (l) =>
        `  <url>\n    <loc>${site}${pathOf(l.meta.lang)}</loc>\n` +
        `    <lastmod>${modifiedOn.get(l.meta.lang)}</lastmod>\n${liens.join('\n')}\n  </url>`,
    )
    .join('\n') +
  '\n</urlset>\n'
await writeFile(join(out, 'sitemap.xml'), sitemap)

/* `llms.txt` n'a pas de directive robots : ce qui est servi depuis la racine du dépôt est signalé
   en commentaire, que les robots ignorent et qu'un lecteur — humain ou assistant — trouve en
   ouvrant le fichier. */
const robots = ['User-agent: *', 'Allow: /', '', `Sitemap: ${site}sitemap.xml`]
for (const file of config.fromRoot ?? []) robots.push(`# ${file}: ${site}${file}`)
await writeFile(join(out, 'robots.txt'), robots.join('\n') + '\n')

console.log(`Vitrine rendue dans ${out} (${locales.length} langues, base ${site})`)
