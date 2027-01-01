/** Как называют улицы в подсказках. */
const KIND = /^(улица|проспект|бульвар|переулок|набережная|площадь|микрорайон)\s+|\s+(улица|проспект|бульвар|переулок|набережная|көшесі)$/i;
/** «проспект Абая» → «Абая», «Кашгарская улица» → «Кашгарская». */
export const shortStreet = (name: string): string => name.replace(KIND, '').replace(/ батыра$/, ' Батыра').replace(/ би$/, ' Би').replace(/^Абылай Хана$/, 'Абылай хана').replace(/^([а-я])/, (c) => c.toUpperCase());
/** «выше Абая», «по Достыку»: большинство улиц уже в родительном падеже. */
export function ofStreet(name: string, along = false): string {
  const s = shortStreet(name);
  if (s === 'Достык') return along ? 'Достыку' : 'Достыка';
  return s.replace(/(ск|н|в)ая( |$)/, '$1ой$2');
}
