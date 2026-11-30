import {audit,parseRunner} from "./rules.js";
/* =====================================================
   ANARCHY // ACTOR IMPORT
   Version 2.0
   Foundry VTT 14 / SRA2 14.5.0
   ===================================================== */

export async function openActorImport(initialJSON) {

const VERSION = "2.0";

if (game.system.id !== "sra2") {
    return ui.notifications.error(
        "Cette macro nécessite Shadowrun Anarchy 2.0."
    );
}

if (!game.user.isGM) {
    return ui.notifications.error(
        "Cette macro est réservée au MJ."
    );
}

const esc = s => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const normalize = s => String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^spe\s*:\s*/, "")
    .replace(/[’‘]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

const ATTRIBUTES = {
    force: "strength",
    agilite: "agility",
    volonte: "willpower",
    logique: "logic",
    charisme: "charisma"
};

const MAX_ATTRIBUTES = {
    strength: "maxStrength",
    agility: "maxAgility",
    willpower: "maxWillpower",
    logic: "maxLogic",
    charisma: "maxCharisma"
};

const GROUPS = {
    traits: "world.anarchy-traits-officiels",
    contacts: "world.anarchy-contacts-officiels",
    pouvoirs_adepte: "world.anarchy-pouvoirs-adepte",
    sorts: "world.anarchy-sorts-officiels",
    cyberware: "world.anarchy-cyberware-officiel",
    bioware: "world.anarchy-bioware-officiel",
    armes: "world.anarchy-armes-officielles",
    armures: "world.anarchy-armures-officielles",
    equipements: "world.anarchy-equipements-officiels",
    cyberdecks: "world.anarchy-cyberdecks-officiels"
};

const packs = game.packs.filter(p =>
    p.documentName === "Item" &&
    (
        p.collection === "sra2.anarchy-items-fr" ||
        (
            p.collection.startsWith("world.anarchy-") &&
            !p.collection.includes("archives")
        )
    )
);

function priority(pack, preferred, type) {
    if (pack === preferred) return 0;

    if (
        type !== "feat" &&
        pack === "sra2.anarchy-items-fr"
    ) return 1;

    if (
        pack.startsWith("world.anarchy-") &&
        !pack.includes("daegann")
    ) return 2;

    if (pack.includes("daegann-complements-base"))
        return 3;

    if (pack.includes("daegann"))
        return 4;

    return 5;
}

const catalog = [];

async function loadCatalog() {
    if (catalog.length) return;

    for (const pack of packs) {
        const index = await pack.getIndex({
            fields: [
                "type",
                "system.slug",
                "system.linkedSkill",
                "system.featType"
            ]
        });

        for (const entry of index) {
            catalog.push({
                pack,
                entry
            });
        }
    }
}

async function resolveItem(
    request,
    type,
    preferred = null,
    linkedSkill = null
) {
    const ref = typeof request === "string"
        ? { nom: request }
        : request;

    if (!ref || typeof ref.nom !== "string") {
        throw new Error("Référence d'objet invalide.");
    }

    const wanted = normalize(ref.nom);

    let matches = catalog.filter(c =>
        c.entry.type === type &&
        (
            normalize(c.entry.name) === wanted ||
            normalize(c.entry.system?.slug) === wanted
        )
    );

    if (ref.compendium) {
        matches = matches.filter(c =>
            c.pack.collection === ref.compendium
        );
    }

    if (ref.id) {
        matches = matches.filter(c =>
            c.entry._id === ref.id
        );
    }

    if (linkedSkill) {
        matches = matches.filter(c =>
            c.entry.system?.linkedSkill === linkedSkill
        );
    }

    if (!matches.length) {
        throw new Error(
            `Objet introuvable : ${ref.nom} (${type})`
        );
    }

    matches.sort((a, b) =>
        priority(a.pack.collection, preferred, type) -
        priority(b.pack.collection, preferred, type)
    );

    const bestPriority = priority(
        matches[0].pack.collection,
        preferred,
        type
    );

    const best = matches.filter(c =>
        priority(
            c.pack.collection,
            preferred,
            type
        ) === bestPriority
    );

    if (best.length > 1) {
        throw new Error(
            `Objet ambigu : ${ref.nom}\n` +
            best.map(c =>
                `${c.pack.collection} / ${c.entry._id}`
            ).join("\n")
        );
    }

    const chosen = best[0];

    const doc = await chosen.pack.getDocument(
        chosen.entry._id
    );

    if (!doc) {
        throw new Error(
            `Impossible de charger ${ref.nom}`
        );
    }

    const data = doc.toObject();

    delete data._id;
    delete data._stats;
    delete data.folder;
    delete data.ownership;
    delete data.sort;

    return {
        data,
        source: chosen.pack.collection,
        ref
    };
}

function numberedFields(values, prefix, max) {
    const result = {};

    for (let i = 0; i < max; i++) {
        result[`${prefix}${i + 1}`] =
            String(values?.[i] ?? "");
    }

    return result;
}

function integer(value, label, min = 0) {
    if (
        !Number.isInteger(value) ||
        value < min
    ) {
        throw new Error(
            `${label} : entier supérieur ou égal à ${min} attendu.`
        );
    }

    return value;
}

function array(value, label) {
    if (value === undefined) return [];

    if (!Array.isArray(value)) {
        throw new Error(`${label} doit être une liste.`);
    }

    return value;
}

async function prepare(raw, ownerId) {

    const errors = [];
    const warnings = [];
    const items = [];
    const sources = [];
    const itemGroups = new Map();
    let correction = null;

    if (!raw || typeof raw !== "object") {
        throw new Error("JSON invalide.");
    }

    if (typeof raw.nom !== "string" || !raw.nom.trim()) {
        throw new Error("Le nom du personnage est obligatoire.");
    }

    if (!raw.metatype) {
        throw new Error("Le métatype est obligatoire.");
    }

    const role = raw.type_personnage ?? "runner";
    if (!["runner", "premier_role", "second_role"].includes(role))
        throw new Error("Type de personnage invalide.");
    const npc = role !== "runner";
    const morale = raw.combativite ?? null;
    if (morale !== null && !["nulle", "faible", "forte", "extreme"].includes(morale))
        throw new Error("Combativité invalide.");
    const automatic = raw.succes_automatiques ?? {};
    if (!automatic || typeof automatic !== "object" || Array.isArray(automatic))
        throw new Error("succes_automatiques doit être un objet.");
    for (const [key, value] of Object.entries(automatic)) integer(value, key);
    if (role === "second_role" && !Object.keys(automatic).length)
        warnings.push("Aucun succès automatique renseigné.");
    if (npc && !morale) warnings.push("Combativité non renseignée.");
    if (npc && ownerId) warnings.push("Attribution joueur ignorée pour le PNJ.");
    if (role === "second_role" && raw.anarchy) warnings.push("Anarchy ramenée à zéro.");
    if (raw.token_lie !== undefined && typeof raw.token_lie !== "boolean")
        throw new Error("token_lie doit être un booléen.");
    const rr = raw.reductions_risque ?? {};
    if (!rr || typeof rr !== "object" || Array.isArray(rr)) throw new Error("reductions_risque doit être un objet.");
    for (const [key, value] of Object.entries(rr)) integer(value, key);
    await loadCatalog();

    async function add(ref, type, preferred, linkedSkill) {
        try {
            const found = await resolveItem(
                ref, type, preferred, linkedSkill
            );

            items.push(found.data);

            sources.push({
                name: found.data.name,
                pack: found.source
            });

            return found;

        } catch (e) {
            errors.push(e.message);
            return null;
        }
    }

    // METATYPE

    const meta = await add(
        raw.metatype,
        "metatype",
        "sra2.anarchy-items-fr"
    );

    // ATTRIBUTS

    const attributes = {};

    for (const [fr, en] of Object.entries(ATTRIBUTES)) {

        const value = raw.attributs?.[fr] ?? 1;

        attributes[en] = integer(value, fr, 1);

        const max = meta?.data.system?.[
            MAX_ATTRIBUTES[en]
        ];

        if (typeof max === "number" && value > max) {
            errors.push(
                `${fr} : ${value} dépasse le plafond du métatype (${max}).`
            );
        }
    }

    // COMPETENCES

    const skills = new Map();

    for (const [name, rating] of Object.entries(
        raw.competences ?? {}
    )) {

        integer(rating, name);

        const found = await add(
            name,
            "skill",
            "sra2.anarchy-items-fr"
        );

        if (!found) continue;

        found.data.system.rating = rating;

        const slug = found.data.system.slug;

        if (skills.has(slug)) {
            errors.push(`Compétence en double : ${name}`);
        }

        skills.set(slug, found.data);
    }

    // SPECIALISATIONS

    for (const spec of array(
        raw.specialisations, "specialisations"
    )) {

        const skill = [...skills.values()].find(s =>
            normalize(s.name) === normalize(spec.competence) ||
            normalize(s.system.slug) === normalize(spec.competence)
        );

        if (!skill) {
            errors.push(
                `Compétence absente pour la spécialisation ${spec.nom}`
            );
            continue;
        }

        await add(
            spec,
            "specialization",
            null,
            skill.system.slug
        );
    }

    // ATOUTS ET EQUIPEMENTS

    const groups = {
        atouts: null,
        ...GROUPS
    };

    for (const [group, preferred] of Object.entries(groups)) {

        for (const ref of array(raw[group], group)) {

            const found = await add(
                ref,
                "feat",
                preferred
            );

            if (!found) continue;

            itemGroups.set(found.data, group);
            const options = found.ref;

            if (options.niveau !== undefined) {
                found.data.system.rating = integer(
                    options.niveau,
                    found.data.name
                );
            }

            if (typeof options.actif === "boolean") {
                found.data.system.active = options.actif;
            }

            if (typeof options.premier_trait === "boolean") {
                found.data.system.isFirstFeat =
                    options.premier_trait;
            }

            if (typeof options.nom_contact === "string") {
                found.data.system.contactName =
                    options.nom_contact;
            }

            if (
                found.data.system.isAChoice ||
                found.data.system.isOptional
            ) {
                warnings.push(
                    `${found.data.name} : choix à vérifier manuellement.`
                );
            }
        }
    }

    // DETECTION DES DOUBLONS

    const seen = new Set();

    for (const item of items) {
        const key = item.type + ":" + normalize(
            item.system?.slug || item.name
        );

        if (seen.has(key)) {
            errors.push(`Objet en double : ${item.name}`);
        }

        seen.add(key);
    }

    // VERIFICATIONS NARRATIVES

    const limits = {
        mots_cles: 5,
        comportements: 4,
        repliques: 4
    };

    for (const [key, limit] of Object.entries(limits)) {
        const values = array(raw[key], key);

        if (values.length > limit) {
            errors.push(
                `${key} : maximum ${limit} entrées.`
            );
        }
    }

    if (game.actors.some(a =>
        normalize(a.name) === normalize(raw.nom)
    )) {
        warnings.push(
            "Un acteur de ce nom existe déjà. Aucun écrasement ne sera effectué."
        );
    }

    if (!npc) { const result = audit(raw,meta?.data.system,items,itemGroups); errors.push(...result.errors); warnings.push(...result.warnings); if(JSON.stringify(result.fix)!==JSON.stringify(raw)) correction=result.fix; }

    const ownership = { default: 0 };

    if (ownerId && !npc) {
        const user = game.users.get(ownerId);

        if (!user || user.isGM) {
            throw new Error("Joueur sélectionné invalide.");
        }

        ownership[ownerId] =
            CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
    }

    const portrait = raw.portrait ||
        meta?.data.img ||
        "icons/svg/mystery-man.svg";

    const actorData = {
        name: raw.nom.trim(),
        type: "character",
        img: portrait,
        ownership,
        flags: { world: { anarchyActorImport: { role, combativite: morale, succes_automatiques: automatic, reductions_risque: rr } } },
        system: {
            attributes,

            resources: {
                yens: integer(
                    raw.nuyens ?? 0, "Nuyens"
                ),
                anarchy: integer(
                    role === "second_role" ? 0 : (raw.anarchy ?? 0), "Anarchy"
                )
            },

            bio: {
                background: esc(
                    raw.historique ?? ""
                ).replace(/\n/g, "<br>"),

                notes: esc(
                    [raw.notes ?? "", npc ? `Rôle : ${role}\nCombativité : ${morale ?? "non renseignée"}\nSuccès automatiques : ${Object.entries(automatic).map(([k,v])=>`${k} : ${v}`).join(" ; ")}\nRR : ${Object.entries(rr).map(([k,v])=>`${k} : ${v}`).join(" ; ")}` : ""].filter(Boolean).join("\n\n")
                ).replace(/\n/g, "<br>"),

                gmDescription: esc(
                    raw.secrets_mj ?? ""
                ).replace(/\n/g, "<br>")
            },

            keywords: numberedFields(
                raw.mots_cles, "keyword", 5
            ),

            behaviors: numberedFields(
                raw.comportements, "behavior", 4
            ),

            catchphrases: numberedFields(
                raw.repliques, "catchphrase", 4
            )
        },

        prototypeToken: {
            name: raw.nom.trim(),
            actorLink: raw.token_lie ?? !npc,
            disposition: npc ? -1 : 1,
            texture: {
                src: raw.token || portrait
            }
        }
    };

    if (raw.armure !== undefined) {
        actorData.system.armorLevel = integer(
            raw.armure, "Armure"
        );
    }

    return {
        actorData,
        items,
        errors,
        warnings,
        sources,
        correction
    };
}

const example = {
    nom: "Ghost",
    metatype: "Ork",
    attributs: {
        force: 3,
        agilite: 4,
        volonte: 3,
        logique: 3,
        charisme: 2
    },
    competences: {
        "Furtivité": 4
    },
    specialisations: [],
    atouts: [],
    traits: [],
    cyberware: [],
    bioware: [],
    sorts: [],
    pouvoirs_adepte: [],
    armes: [],
    armures: [],
    equipements: [],
    contacts: [],
    cyberdecks: [],
    nuyens: 5000,
    anarchy: 0,
    historique: "Ancien mercenaire.",
    mots_cles: ["Sniper", "Mercenaire"],
    comportements: ["Toujours repérer les issues."],
    repliques: ["Une balle suffit."]
};

const players = game.users.filter(u => !u.isGM);

const playerOptions = players.map(u =>
    `<option value="${esc(u.id)}">${esc(u.name)}</option>`
).join("");

const style = `
    <style>
    .runner-import {
        background: #15191e;
        color: #e5e5e5;
        padding: 16px;
        border: 1px solid #ed922e;
        border-radius: 5px;
    }
    .runner-import h2,
    .runner-import h3 {
        color: #ed922e;
        border-bottom: 1px solid #754d29;
    }
    .runner-import textarea,
    .runner-import select {
        background: #0c1014;
        color: #b6dfc7;
        border: 1px solid #555;
        width: 100%;
        padding: 8px;
    }
    .runner-import textarea {
        font-family: monospace;
        min-height: 360px;
        resize: vertical;
    }
    </style>
`;

function openImport(initial = JSON.stringify(example, null, 2), selectedOwner = "") {

    new Dialog({
        title: `ANARCHY // ACTOR IMPORT v${VERSION}`,

        content: style + `
        <div class="runner-import">

            <h2>01 // IDENTIFICATION</h2>

            <label>Attribuer le PJ à :</label>

            <select id="runner-owner">
                <option value="">MJ uniquement</option>
                ${playerOptions}
            </select>

            <h2>02 // DONNEES DU PERSONNAGE</h2>

            <p>Remplacer l'exemple par le JSON du personnage.</p>

            <input type="file" id="runner-file" accept=".json,application/json"><textarea id="runner-json"></textarea>

        </div>`,

        render: html => {
            html.find("#runner-json").val(initial);
            html.find("#runner-owner").val(selectedOwner);
            html.find("#runner-file").on("change",async e=>{try{const f=e.target.files[0];if(f)html.find("#runner-json").val(JSON.stringify(parseRunner(await f.text()),null,2));}catch(e){ui.notifications.error(e.message);}});
        },

        buttons: {

            preview: {
                label: "Vérifier et prévisualiser",

                callback: async html => {

                    const input = html.find(
                        "#runner-json"
                    ).val();

                    const owner = html.find(
                        "#runner-owner"
                    ).val();

                    try {
                        ui.notifications.info(
                            "Analyse du personnage et des compendiums..."
                        );

                        const raw = parseRunner(input);

                        const prepared = await prepare(
                            raw, owner
                        );

                        openPreview(prepared, input, owner);

                    } catch (e) {

                        ui.notifications.error(e.message);

                        openImport(input, owner);
                    }
                }
            },

            cancel: {
                label: "Annuler"
            }
        },

        default: "preview"

    }, { width: 780 }).render(true);
}

function openPreview(prepared, original, owner) {

    const {
        actorData,
        items,
        errors,
        warnings,
        sources
    } = prepared;

    const errorHTML = errors.map(e =>
        `<li style="color:#ff7777">${esc(e)}</li>`
    ).join("");

    const warningHTML = warnings.map(w =>
        `<li style="color:#efb76b">${esc(w)}</li>`
    ).join("");

    const attrHTML = Object.entries(ATTRIBUTES)
        .map(([fr, en]) =>
            `<li>${esc(fr)} : ${actorData.system.attributes[en]}</li>`
        ).join("");

    const itemHTML = items.map((item, i) => `
        <li>
            <strong>${esc(item.name)}</strong>
            ${item.type === "skill"
                ? ` — Niveau ${item.system.rating}`
                : ""}
            <small style="color:#a5a5a5">
                (${esc(sources[i].pack)})
            </small>
        </li>
    `).join("");

    const buttons = {
        back: {
            label: "Modifier le JSON",
            callback: () => openImport(original, owner)
        },
        cancel: {
            label: "Annuler"
        }
    };

    if (prepared.correction) buttons.correct = {label: "Proposer les corrections", callback: () => openImport(JSON.stringify(prepared.correction,null,2),owner)};
    if (!errors.length) {

        buttons.create = {

            label: "Créer le personnage",

            callback: async () => {

                let actor = null;

                try {

                    actor = await Actor.create({
                        ...actorData,
                        items
                    });

                    if (!actor) {
                        throw new Error(
                            "Création annulée ou refusée."
                        );
                    }

                    ui.notifications.info(
                        `Acteur créé : ${actor.name}`
                    );

                    actor.sheet.render(true);

                } catch (e) {

                    console.error(
                        "ANARCHY ACTOR IMPORT",
                        e
                    );

                    ui.notifications.error(
                        e.message +
                        (actor
                            ? " Un acteur a été créé : vérifier sa fiche."
                            : "")
                    );
                }
            }
        };
    }

    new Dialog({

        title: "ANARCHY // VALIDATION",

        content: style + `
        <div class="runner-import">

            <h2>${esc(actorData.name)}</h2>

            <p>Rôle : ${esc(actorData.flags.world.anarchyActorImport.role)} — Token ${actorData.prototypeToken.actorLink ? "lié" : "indépendant"}</p>
            <p>Combativité : ${esc(actorData.flags.world.anarchyActorImport.combativite ?? "—")}</p>
            <p>Succès automatiques : ${esc(JSON.stringify(actorData.flags.world.anarchyActorImport.succes_automatiques))}</p>
            <h3>Attributs</h3>
            <ul>${attrHTML}</ul>

            <p>Nuyens : ${actorData.system.resources.yens}</p>

            <h3>Objets à importer : ${items.length}</h3>

            <div style="max-height:250px;overflow:auto">
                <ul>${itemHTML}</ul>
            </div>

            <h3>Vérifications</h3>

            ${errors.length
                ? `<p>Import bloqué : ${errors.length} erreur(s).</p>
                   <ul>${errorHTML}</ul>`
                : `<p style="color:#9ed6ae">
                    Aucun blocage technique détecté.
                   </p>`}

            <ul>${warningHTML}</ul>

        </div>`,

        buttons,

        default: errors.length ? "back" : "create"

    }, { width: 780 }).render(true);
}

openImport(initialJSON);
}