/** Types a foreign key can link: lengths do not count. TINYINT is missing because DBML and SQL read it as BOOLEAN. */
const FAMILIES = [
  ['INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'MEDIUMINT', 'SERIAL', 'BIGSERIAL', 'SMALLSERIAL'],
  ['CHAR', 'VARCHAR', 'TEXT', 'TINYTEXT', 'MEDIUMTEXT', 'LONGTEXT'],
  ['DECIMAL', 'NUMERIC'],
  ['TIMESTAMP', 'DATETIME'],
];
const familyOf = new Map(FAMILIES.flatMap(types => types.map(type => [type, types[0]] as const)));

/**
 * Whether a relationship can link columns of these two types (BUG-178). The canvas, the DBML reader and the DBML linter
 * all ask here. `enumNames` holds the enums of a DBML text in lower case, because there a column has the name of its enum.
 */
export function canRelateTypes(left: string, right: string, enumNames?: Set<string>): boolean {
  const family = (type: string) => {
    const name = type.split('(')[0].replaceAll('"', '').trim().toUpperCase();
    return enumNames?.has(name.toLowerCase()) ? 'ENUM' : familyOf.get(name) ?? name;
  };
  return family(left) === family(right);
}
