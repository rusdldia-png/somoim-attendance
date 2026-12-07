import type {CSSProperties} from 'react';

// Stable, contrast-checked pairs; never derived from attendance or month ordering.
const venuePalette=[
  ['#e6efff','#184d98','#3973c5'],
  ['#eee8ff','#6435a3','#8254b8'],
  ['#fff1d6','#885000','#b47718'],
  ['#dff3ed','#145f4c','#2c826b'],
  ['#ffe8e4','#963d32','#ba6256'],
  ['#e2f2f8','#14556e','#39809b'],
] as const;
// Only the compact calendar label changes. Detail cards retain the full venue.
export function calendarVenueLabel(label:string):string {
  return label.replace(/종합운동장인공암벽장/g,' 암벽장').replace(/인공암벽장/g,' 암벽장').replace(/점$/,'').trim();
}
export function gymColorStyle(place:string):CSSProperties {
  const key=place.normalize('NFKC').toLowerCase().replace(/\s+/g,'').replace(/점$/,'');
  let hash=2166136261;
  for(const char of key)hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;
  const [background,ink,accent]=venuePalette[key.includes('문래')?0:key.includes('강남')?1:key.includes('잠실')?2:hash%venuePalette.length];
  return {'--gym-bg':background,'--gym-ink':ink,'--gym-accent':accent} as CSSProperties;
}
