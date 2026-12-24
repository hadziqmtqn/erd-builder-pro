/** The same two checks in every way a user can write the block. The converter and the linter have to agree on all of them. */
export const CHECKS_BLOCKS: [form: string, block: string][] = [
  ['as the app writes it', "  Checks {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['with a } in a line comment behind the opening brace', "  Checks { // }\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['with a } in a block comment behind the opening brace', "  Checks { /* } */\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['with a } in comments between the checks', "  Checks {\n    // }\n    `price > 0` [name: 'chk_price']\n    /*\n    }\n    */\n    `stock <> '}'`\n  }"],
  ['below Indexes', "  Indexes {\n    price [name: \"by_price\"]\n  }\n  Checks {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['below Indexes on one line', "  Indexes { price }\n  Checks {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['with the opening brace on its own line', "  Checks\n  {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['with a comment above the opening brace', "  Checks // }\n\n  {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  }"],
  ['on one line', "  Checks { `price > 0` [name: 'chk_price'] `stock <> '}'` }"],
  ['on one line with a comment behind it', "  Checks { `price > 0` [name: 'chk_price'] `stock <> '}'` } // }"],
  ['with checks next to both braces', "  Checks { `price > 0` [name: 'chk_price']\n    `stock <> '}'` }"],
  ['with a line comment behind the closing brace', "  Checks {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  } // done }"],
  ['with a block comment behind the closing brace', "  Checks {\n    `price > 0` [name: 'chk_price']\n    `stock <> '}'`\n  } /* done\n  with checks } */"],
  ['in two blocks', "  Checks { `price > 0` [name: 'chk_price'] }\n  Checks {\n    `stock <> '}'`\n  }"],
];

/** A table with the block, and one below it with `line` in it. */
export const withChecks = (block: string, line = 'id BIGINT [pk]') =>
  `Table products {\n  price INTEGER [note: 'Checks {']\n  stock VARCHAR\n${block}\n}\n\nTable orders {\n  ${line}\n}\n`;

/** The number of `line` in that text. */
export const lineBelowChecks = (block: string) => withChecks(block).split('\n').length - 2;
