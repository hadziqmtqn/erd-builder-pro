import { describe, expect, it } from 'vitest';
import { columnOfModel, pluralize, tableOfColumn, tableOfModel } from '../laravel-names';

// Everything expected here is what Laravel 13.48 itself gives, with Str::plural(), Model::getForeignKey(), Model::getTable()
// and the table of constrained().
const plurals = `
  user users, api_key api_keys, category categories, company companies, country countries, city cities, day days, survey surveys,
  gateway gateways, journey journeys, boy boys, soliloquy soliloquies, address addresses, class classes, process processes,
  progress progress, status statuses, order_status order_statuses, bus buses, box boxes, tax taxes, fax faxes, branch branches,
  batch batches, brush brushes, dish dishes, quiz quizzes, ox oxen, mouse mice, louse lice, house houses, warehouse warehouses,
  matrix matrices, index indices, vertex vertices, hive hives, gulf gulfs, wife wives, knife knives, shelf shelves, roof roofs,
  chief chiefs, analysis analyses, crisis crises, basis bases, thesis theses, axis axes, testis testes, medium media,
  stadium stadiums, datum data, quantum quanta, taxon taxa, criterion criteria, person people, sales_person sales_people, man men,
  woman women, human humans, child children, foot feet, goose geese, hero heroes, potato potatoes, tomato tomatoes, photo photos,
  video videos, echo echoes, volcano volcanoes, buffalo buffalo, alumnus alumni, cactus cacti, nucleus nuclei, radius radii,
  virus viri, campus campuses, bonus bonuses, alias aliases, lens lenses, gas gases, plus pluses, series series, news news,
  data data, user_data user_datas, media media, social_media social_media, software software, hardware hardware,
  information information, equipment equipment, staff staff, feedback feedback, sms sms, metadata metadata, settings settings,
  sheep sheep, species species, money money, leaf leaves, loaf loaves, thief thieves, tooth teeth, atlas atlases, canvas canvases,
  cafe cafes, safe safes, die dice, curriculum curricula, genus genera, niveau niveaux, tornado tornadoes, motto mottoes,
  turf turfs, corpus corpuses, opus opuses, graffito graffiti, passerby passersby, penny pennies, ganglion ganglions, sex sexes,
  trilby trilbys, money_transfer money_transfers, currency currencies, employee employees, cache caches, price prices,
  course courses, database databases, movie movies, cookie cookies, shoe shoes, axe axes, reply replies, quantity quantities,
  sea_bass sea_basses, recommended recommended, related related, related_item related_items, kelas kelas, kategori kategoris,
  item_ item_, 2fa 2fas
`.trim().split(/,\s*/).map(pair => pair.split(' '));

describe('The names Laravel makes (BUG-177)', () => {
  it('gives the plural of Laravel', () => {
    expect(plurals.map(([word]) => `${word} ${pluralize(word)}`)).toEqual(plurals.map(pair => pair.join(' ')));
  });

  it.each([
    ['User', 'user_id', 'users'], ['ApiKey', 'api_key_id', 'api_keys'], ['OrderItem', 'order_item_id', 'order_items'], ['UserData', 'user_data_id', 'user_data'], ['Person', 'person_id', 'people'],
    ['SalesPerson', 'sales_person_id', 'sales_people'], ['Media', 'media_id', 'media'], ['NewsItem', 'news_item_id', 'news_items'], ['APIToken', 'a_p_i_token_id', 'a_p_i_tokens'], ['User2fa', 'user2fa_id', 'user2fas'],
    ['OrderStatus', 'order_status_id', 'order_statuses'], ['FAQ', 'f_a_q_id', 'f_a_q_s'],
  ])('gives the model %s the column %s and the table %s', (model, column, table) => {
    expect([columnOfModel(model), tableOfModel(model)]).toEqual([column, table]);
  });

  it.each([
    ['user_id', 'id', 'users'], ['team_uuid', 'uuid', 'teams'], ['team_uuid', 'id', 'team_uuids'], ['user', 'id', 'users'], ['id_card_id', 'id', 'id_cards'], ['user_id_id', 'id', 'user_ids'], ['userId', 'id', 'userIds'], ['parent_id_code', 'id', 'parents'],
  ])('takes for the column %s and the key %s the table %s', (column, key, table) => {
    expect(tableOfColumn(column, key)).toBe(table);
  });
});
