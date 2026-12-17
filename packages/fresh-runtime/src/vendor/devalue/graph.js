// Adapted from @frsh/fresh dist/vendor/devalue (MIT). See THIRD_PARTY_NOTICES.md.
// The largest valid value for a JavaScript array's `length` property,
// and the largest valid array index (one less than the max length).
export const MAX_ARRAY_LEN = 2 ** 32 - 1;
export const MAX_ARRAY_INDEX = MAX_ARRAY_LEN - 1;

/** @type {Record<string, string>} */
export const escaped = {
  '<': '\\u003C',
  '\\': '\\\\',
  '\b': '\\b',
  '\f': '\\f',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

export class DevalueError extends Error {
  /**
   * @param {string} message
   * @param {string[]} keys
   * @param {any} [value] - The value that failed to be serialized
   * @param {any} [root] - The root value being serialized
   */
  constructor(message, keys, value, root) {
    super(message);
    this.name = 'DevalueError';
    this.path = keys.join('');
    this.value = value;
    this.root = root;
  }
}

/** @param {any} thing */
export function is_primitive(thing) {
  return thing === null || (typeof thing !== 'object' && typeof thing !== 'function');
}

const object_proto_names = /* @__PURE__ */ Object.getOwnPropertyNames(Object.prototype)
  .sort()
  .join('\0');

/** @param {any} thing */
export function is_plain_object(thing) {
  const proto = Object.getPrototypeOf(thing);

  return (
    proto === Object.prototype ||
    proto === null ||
    Object.getPrototypeOf(proto) === null ||
    Object.getOwnPropertyNames(proto).sort().join('\0') === object_proto_names
  );
}

/** @param {any} thing */
export function get_type(thing) {
  return Object.prototype.toString.call(thing).slice(8, -1);
}

/** @param {string} char */
function get_escaped_char(char) {
  switch (char) {
    case '"':
      return '\\"';
    case '<':
      return '\\u003C';
    case '\\':
      return '\\\\';
    case '\n':
      return '\\n';
    case '\r':
      return '\\r';
    case '\t':
      return '\\t';
    case '\b':
      return '\\b';
    case '\f':
      return '\\f';
    case '\u2028':
      return '\\u2028';
    case '\u2029':
      return '\\u2029';
    default:
      return char < ' ' ? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}` : '';
  }
}

/** @param {string} str */
export function stringify_string(str) {
  let result = '';
  let last_pos = 0;
  const len = str.length;

  for (let i = 0; i < len; i += 1) {
    const char = str[i];
    const replacement = get_escaped_char(char);
    if (replacement) {
      result += str.slice(last_pos, i) + replacement;
      last_pos = i + 1;
    }
  }

  return `"${last_pos === 0 ? str : result + str.slice(last_pos)}"`;
}

/** @param {Record<string | symbol, any>} object */
export function enumerable_symbols(object) {
  return Object.getOwnPropertySymbols(object).filter(
    (symbol) => Object.getOwnPropertyDescriptor(object, symbol).enumerable,
  );
}

const is_identifier = /^[a-zA-Z_$][a-zA-Z_$0-9]*$/;

/** @param {string} key */
export function stringify_key(key) {
  return is_identifier.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']';
}

/** @param {number} n */
export function is_valid_array_index(n) {
  if (!Number.isInteger(n)) return false;
  if (n < 0) return false;
  if (n > MAX_ARRAY_INDEX) return false;
  return true;
}

/** @param {number} n */
export function is_valid_array_len(n) {
  if (!Number.isInteger(n)) return false;
  if (n < 0) return false;
  if (n > MAX_ARRAY_LEN) return false;
  return true;
}

/** @param {string} s */
function is_valid_array_index_string(s) {
  if (s.length === 0) return false;
  if (s.length > 1 && s.charCodeAt(0) === 48) return false; // leading zero
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  // by this point we know it's a string of digits, but it has to be within
  // the range of valid array indices
  return is_valid_array_index(+s);
}

/**
 * Finds the populated indices of an array.
 * @param {unknown[]} array
 */
export function valid_array_indices(array) {
  const keys = Object.keys(array);
  let i = keys.length - 1;
  for (; i >= 0; i--) {
    if (is_valid_array_index_string(keys[i])) {
      break;
    }
  }
  keys.length = i + 1;
  return keys;
}
const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$';
const reserved =
  /^(?:do|if|in|for|int|let|new|try|var|byte|case|char|else|enum|goto|long|this|void|with|await|break|catch|class|const|final|float|short|super|throw|while|yield|delete|double|export|import|native|return|switch|throws|typeof|boolean|default|extends|finally|package|private|abstract|continue|debugger|function|volatile|interface|protected|transient|implements|instanceof|synchronized)$/;
/** @param {number} num */
function get_name(num) {
  let name = '';

  do {
    name = chars[num % chars.length] + name;
    num = ~~(num / chars.length) - 1;
  } while (num >= 0);

  return reserved.test(name) ? `${name}0` : name;
}

export function inspectGraph(value, replacer) {
  const counts = new Map();

  /** @type {string[]} */
  const keys = [];

  /** @type {Map<any, string | undefined>} */
  const custom = new Map();

  /** @param {any} thing */
  function walk(thing) {
    if (!is_primitive(thing)) {
      if (counts.has(thing)) {
        counts.set(thing, counts.get(thing) + 1);
        return;
      }

      counts.set(thing, 1);

      if (replacer) {
        let calledWalk = false;
        const str = replacer(thing, (value) => {
          calledWalk = true;
          walk(value);
          return '<placeholder>';
        });

        if (typeof str === 'string') {
          // If the replacer called walk, then we need to handle the possiblilty that inner values
          // are seen multiple times, and may need to be deduped with a name. In that case run the
          // replacer again during stringify.
          custom.set(thing, calledWalk ? undefined : str);
          return;
        }
      }

      if (typeof thing === 'function') {
        throw new DevalueError(`Cannot stringify a function`, keys, thing, value);
      }

      const type = get_type(thing);

      switch (type) {
        case 'Number':
        case 'BigInt':
        case 'String':
        case 'Boolean':
        case 'Date':
        case 'RegExp':
        case 'URL':
        case 'URLSearchParams':
          return;

        case 'Array':
          /** @type {any[]} */ (thing).forEach((value, i) => {
            keys.push(`[${i}]`);
            walk(value);
            keys.pop();
          });
          break;

        case 'Set':
          Array.from(thing).forEach(walk);
          break;

        case 'Map':
          for (const [key, value] of thing) {
            keys.push(`.get(${is_primitive(key) ? stringify_primitive(key) : '...'})`);
            walk(value);
            keys.pop();
          }
          break;

        case 'Int8Array':
        case 'Uint8Array':
        case 'Uint8ClampedArray':
        case 'Int16Array':
        case 'Uint16Array':
        case 'Float16Array':
        case 'Int32Array':
        case 'Uint32Array':
        case 'Float32Array':
        case 'Float64Array':
        case 'BigInt64Array':
        case 'BigUint64Array':
        case 'DataView':
          walk(thing.buffer);
          return;

        case 'ArrayBuffer':
          return;

        case 'Temporal.Duration':
        case 'Temporal.Instant':
        case 'Temporal.PlainDate':
        case 'Temporal.PlainTime':
        case 'Temporal.PlainDateTime':
        case 'Temporal.PlainMonthDay':
        case 'Temporal.PlainYearMonth':
        case 'Temporal.ZonedDateTime':
          return;

        default:
          if (!is_plain_object(thing)) {
            throw new DevalueError(`Cannot stringify arbitrary non-POJOs`, keys, thing, value);
          }

          if (enumerable_symbols(thing).length > 0) {
            throw new DevalueError(`Cannot stringify POJOs with symbolic keys`, keys, thing, value);
          }

          for (const key of Object.keys(thing)) {
            if (key === '__proto__') {
              throw new DevalueError(
                `Cannot stringify objects with __proto__ keys`,
                keys,
                thing,
                value,
              );
            }

            keys.push(stringify_key(key));
            walk(thing[key]);
            keys.pop();
          }
      }
    } else if (typeof thing === 'symbol') {
      throw new DevalueError(`Cannot stringify a Symbol primitive`, keys, thing, value);
    }
  }

  walk(value);

  const names = new Map();

  Array.from(counts)
    .filter((entry) => entry[1] > 1)
    .sort((a, b) => b[1] - a[1])
    .forEach((entry, i) => {
      names.set(entry[0], get_name(i));
    });
  return { custom, names };
}
