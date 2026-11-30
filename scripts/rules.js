export const RULES="Anarchy 2.0 pp. 83–86. Runner : 375000 ¥, au plus un attribut au maximum du métatype, compétences max 5, RR cumulée max 1 attribut/compétence et 2 spécialisation. Attribut 10000 par point, dernier point au maximum 20000. Compétence et spécialisation 2500 par point/entrée. Atout 5000 par niveau. Sort 5000. Arme normale 2500, spécialiste 5000. Armure 2500 par point. Équipement standard 2500 sauf coût particulier. Commlink et Faux SIN gratuits à la création. Respecter les minima du métatype. Ne pas inventer les coûts manquants.";
export function parseRunner(input){let s=String(input).trim().replace(/^\uFEFF/,"").replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"");try{return JSON.parse(s)}catch(e){if(!s.includes("&#x20;")&&!s.includes("&#32;"))throw e;return JSON.parse(s.replace(/&#x20;|&#32;/gi," ").replace(/\\\r?\n/g,"\n"));}}
export const ATTR={force:"Strength",agilite:"Agility",volonte:"Willpower",logique:"Logic",charisme:"Charisma"};
export function audit(raw,meta,items,groups){
const errors=[],warnings=[],fix=structuredClone(raw);let total=0,unknown=[],maxed=0;const rr=new Map(),specParents=new Map();
for(const [fr,en] of Object.entries(ATTR)){const v=raw.attributs?.[fr]??1,max=meta?.["max"+en],min=meta?.["min"+en];if(!Number.isInteger(max)){unknown.push("plafond "+fr);continue;}if(v===max)maxed++;if(v>max){fix.attributs??={};fix.attributs[fr]=max;}if(Number.isInteger(min)&&v<min){errors.push(fr+" inférieur au minimum "+min);fix.attributs??={};fix.attributs[fr]=min;}total+=v*10000+(v===max?10000:0);}
if(maxed>1)errors.push("Plus d’un attribut au maximum.");
for(const [name,v] of Object.entries(raw.competences??{})){if(v>5){errors.push(name+" dépasse 5");fix.competences[name]=5;}total+=v*2500;}
total+=(raw.specialisations??[]).length*2500;
for(const item of items){const s=item.system??{};if(item.type==="specialization")specParents.set(s.slug,s.linkedSkill);if(item.type!=="feat")continue;const g=groups.get(item);let cost;
if(g==="sorts")cost=5000;
else if(g==="equipements"&&["Commlink","Faux SIN"].includes(item.name))cost=0;
else if(["armes","armures","equipements","cyberdecks"].includes(g)){
const explicit=String(s.description??"").match(/Prix officiel\s*:\s*([\d\s\u00a0\u202f]+)\s*¥/i);
if(explicit)cost=Number(explicit[1].replace(/\s/g,""));
else if(g==="armures"&&Number.isInteger(s.armorValue)&&Number.isInteger(s.rating))cost=s.armorValue*2500+s.rating*5000;
else if(g==="equipements"&&s.cost==="equipment"&&s.rating===0)cost=2500;
else unknown.push(item.name+" (tarif équipement à confirmer)");
}
else if(Number.isInteger(s.rating)&&s.rating>=0)cost=s.rating*5000;else unknown.push(item.name+" (niveau inconnu)");
if(cost!==undefined)total+=cost;
const walk=(obj)=>{if(!obj||typeof obj!=="object")return;if(typeof obj.rrType==="string"&&Number.isFinite(obj.rrValue)&&obj.rrValue>0){const k=obj.rrType+":"+obj.rrTarget;rr.set(k,(rr.get(k)??0)+obj.rrValue);}else for(const v of Object.values(obj))walk(v);};walk(s.rrList);
}
for(const [key,v] of rr){const [type,target]=key.split(":");if(["attribute","skill"].includes(type)&&v>1)errors.push("RR "+key+" = "+v+" (max 1)");else if(type==="specialization"){const parent=specParents.get(target);const sum=v+(rr.get("skill:"+parent)??0);if(sum>2)errors.push("RR cumulée "+key+" = "+sum+" (max 2)");if(!parent)warnings.push("RR spécialisation à vérifier : "+target);}else if(!["attribute","skill"].includes(type))warnings.push("RR non classée : "+key);}
if(total>375000)errors.push("Budget minimum dépassé : "+total+" ¥.");
if(unknown.length)warnings.push("Budget partiel : "+total+" ¥. Coûts à vérifier : "+unknown.join(", "));else {const balance=375000-total;if(balance>=0&&raw.nuyens!==balance){errors.push("Solde attendu : "+balance+" ¥.");fix.nuyens=balance;}}
warnings.push("RR conditionnelles, choix d’atouts, Essence et prérequis à contrôler par le MJ.");
return {errors,warnings,fix};
}
