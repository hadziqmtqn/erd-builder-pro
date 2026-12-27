/*!
 * The names that Laravel makes from a model or a foreign key column.
 *
 * The plural rules are those of doctrine/inflector, which Laravel uses, in the same order. Its word lists are here
 * without the words that the rules already get right and those that cannot be a column name.
 *
 * Copyright (c) 2006-2015 Doctrine Project
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 * Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

/** Words whose plural is the same. */
const UNCHANGED = new RegExp(`^(?:\\w+media|\\w+ware|${`
  advice aircraft amoyese art audio baggage bison borghese bream buffalo butter cantus carp cattle chassis clothing coal cod
  coitus compensation congoese coreopsis cotton data deer djinn education eland elk emoji equipment evidence faroese feedback
  fish flounder flour foochowese food furniture genevese genoese gilbertese gold homework hottentotese impatience information
  jedi kin kiplingese knowledge kongoese leather love lucchese luggage mackerel maltese management media metadata money moose
  music nankingese nexus niasese nutrition offspring oil patience pekingese people piedmontese pistoiese plankton pokemon
  police polish portuguese progress rain recommended related research rice salmon sand sarawakese shavese sheep silk soap
  spam staff sugar swine talent toothpaste traffic travel trivia trout tuna us vermontese vinegar weather wenchowese wheat
  whiting wildebeest wood wool yengeese
`.trim().split(/\s+/).join('|')})$`, 'i');

const IRREGULAR = new Map(`
  alga algae, atlas atlases, blouse blouses, cafe cafes, canvas canvases, chateau chateaux, curriculum curricula, die dice,
  domino dominoes, echo echoes, epoch epochs, gas gases, genus genera, goose geese, graffito graffiti,
  hippopotamus hippopotami, human humans, iris irises, larva larvae, leaf leaves, lens lenses, loaf loaves,
  memorandum memoranda, motto mottoes, mythos mythoi, niveau niveaux, numen numina, passerby passersby, penis penises,
  plateau plateaux, safe safes, stadium stadiums, thief thieves, tooth teeth, tornado tornadoes, trilby trilbys, turf turfs
`.trim().split(/,\s*/).map(pair => pair.split(' ') as [string, string]));

/** The first rule that matches the end of a word gives its plural. */
const RULES: [RegExp, string][] = [
  [/(s)tatus$/i, '$1tatuses'],
  [/(quiz)$/i, '$1zes'],
  [/^(ox)$/i, '$1en'],
  [/([ml])ouse$/i, '$1ice'],
  [/(matr|vert|ind)(?:ix|ex)$/i, '$1ices'],
  [/(x|ch|ss|sh)$/i, '$1es'],
  [/([^aeiouy]|qu)y$/i, '$1ies'],
  [/(hive|gulf)$/i, '$1s'],
  [/(?:([^f])fe|([lr])f)$/i, '$1$2ves'],
  [/sis$/i, 'ses'],
  [/([ti])um$/i, '$1a'],
  [/(tax)on$/i, '$1a'],
  [/(c)riterion$/i, '$1riteria'],
  [/(p)erson$/i, '$1eople'],
  [/(m)an$/i, '$1en'],
  [/(c)hild$/i, '$1hildren'],
  [/(f)oot$/i, '$1eet'],
  [/(buffal|her|potat|tomat|volcan)o$/i, '$1oes'],
  [/(alumn|bacill|cact|foc|fung|nucle|radi|stimul|syllab|termin|vir)us$/i, '$1i'],
  [/us$/i, 'uses'],
  [/(alias)$/i, '$1es'],
  [/(analys|ax|cris|test|thes)is$/i, '$1es'],
  [/s$/i, 's'],
  [/$/, 's'],
];

/** The plural of an English word, or of a snake_case name that ends in one. */
export function pluralize(word: string): string {
  if (UNCHANGED.test(word) || !/[A-Za-z0-9\u0080-\uFFFF]$/.test(word)) return word;
  const lower = word.toLowerCase();
  const [pattern, ending] = RULES.find(([rule]) => rule.test(word))!;
  const plural = IRREGULAR.get(lower) ?? word.replace(pattern, ending);
  return word !== lower && word === word.toUpperCase() ? plural.toUpperCase() : plural;
}

const snake = (name: string) => name.replace(/(.)(?=[A-Z])/g, '$1_').toLowerCase();

/** The foreign key column of a model: api_key_id for ApiKey. */
export const columnOfModel = (model: string) => `${snake(model)}_id`;

/** The table of a model: api_keys for ApiKey. Only its last word gets a plural. */
export const tableOfModel = (model: string) => snake(model.replace(/[A-Z]?[^A-Z]*$/, pluralize));

/** The table that constrained() takes from the name of a column: api_keys for api_key_id. */
export function tableOfColumn(column: string, key: string): string {
  const end = column.lastIndexOf(`_${key}`);
  return pluralize(end < 0 ? column : column.slice(0, end));
}
