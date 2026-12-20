/**
 * Writes the types of `deno doc --json` as TypeScript.
 *
 * `renderDeclarationSignature` of the export corpus shortens a union and other types without a name
 * to `unknown`. Its output is committed in the MCP package, so the reference has its own writer.
 */

export type Json = Readonly<Record<string, unknown>>;

/** Line length of a signature before its parts get their own lines. */
const LINE_LIMIT = 80;

export function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The objects of a list, or an empty list for another value. */
export function list(value: unknown): readonly Json[] {
  return Array.isArray(value) ? value.filter(isJson) : [];
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Write a type. `repr` is the text of `deno doc` for a kind that this function does not know. */
export function renderType(type: unknown): string {
  if (!isJson(type)) return 'unknown';
  const { kind, value } = type;
  const many = (separator: string) => list(value).map(renderOperand).join(separator);
  switch (kind) {
    case 'literal':
      return renderLiteral(value) ?? text(type.repr);
    case 'typeRef':
      if (isJson(value)) return text(value.typeName) + renderTypeArguments(value.typeParams);
      break;
    case 'union':
      return many(' | ');
    case 'intersection':
      return many(' & ');
    case 'array':
      return `${renderOperand(value)}[]`;
    case 'tuple':
      return `[${list(value).map(renderType).join(', ')}]`;
    case 'rest':
      return `...${renderType(value)}`;
    case 'optional':
      return `${renderType(value)}?`;
    case 'parenthesized':
      return `(${renderType(value)})`;
    case 'typeOperator':
      if (isJson(value)) return `${text(value.operator)} ${renderOperand(value.tsType)}`;
      break;
    case 'typeQuery':
      return `typeof ${text(value) || text(type.repr)}`;
    case 'this':
      return 'this';
    case 'infer':
      if (isJson(value)) return `infer ${renderTypeParameter(value.typeParam ?? value)}`;
      break;
    case 'indexedAccess':
      if (isJson(value)) return `${renderOperand(value.objType)}[${renderType(value.indexType)}]`;
      break;
    case 'conditional':
      if (isJson(value)) {
        return `${renderOperand(value.checkType)} extends ${renderType(value.extendsType)} ? ` +
          `${renderType(value.trueType)} : ${renderType(value.falseType)}`;
      }
      break;
    case 'mapped':
      if (isJson(value)) return renderMapped(value);
      break;
    case 'importType':
      if (isJson(value)) {
        const name = text(value.qualifier);
        return `import('${text(value.specifier)}')${name && `.${name}`}` +
          renderTypeArguments(value.typeParams);
      }
      break;
    case 'typePredicate':
      if (isJson(value)) {
        const subject = isJson(value.param) && text(value.param.name) || 'this';
        const is = value.type ? ` is ${renderType(value.type)}` : '';
        return `${value.asserts ? 'asserts ' : ''}${subject}${is}`;
      }
      break;
    case 'fnOrConstructor':
      if (isJson(value)) {
        return `${
          Object.hasOwn(value, 'constructor') && Reflect.get(value, 'constructor') === true
            ? 'new '
            : ''
        }` +
          `${renderTypeParameters(value.typeParams)}(${
            renderParameters(value.params).join(', ')
          })` +
          ` => ${renderType(value.tsType)}`;
      }
      break;
    case 'typeLiteral':
      if (isJson(value)) return inBraces(renderMembers(value));
      break;
  }
  return text(type.repr) || text(value) || 'unknown';
}

/** Types that need parentheses inside an array, a union or an operator. */
const COMPOUND = new Set(['union', 'intersection', 'fnOrConstructor', 'conditional', 'infer']);

function renderOperand(type: unknown): string {
  const rendered = renderType(type);
  const compound = isJson(type) && COMPOUND.has(text(type.kind)) && list(type.value).length !== 1;
  return compound ? `(${rendered})` : rendered;
}

function renderLiteral(value: unknown): string | undefined {
  if (!isJson(value)) return undefined;
  if (value.kind === 'string') {
    return `'${text(value.string).replace(/[\\']/g, '\\$&').replaceAll('\n', '\\n')}'`;
  }
  if (value.kind === 'template') {
    const parts = list(value.tsTypes).map((part) => {
      const literal = isJson(part.value) && part.value.kind === 'string'
        ? text(part.value.string)
        : undefined;
      return literal ?? `\${${renderType(part)}}`;
    });
    return `\`${parts.join('')}\``;
  }
  const raw = value[text(value.kind)];
  return raw === undefined ? undefined : String(raw);
}

function renderMapped(value: Json): string {
  const sign = (modifier: unknown, word: string) =>
    modifier === '+' || modifier === '-' ? `${modifier}${word}` : modifier ? word : '';
  const readonly = sign(value.readonly, 'readonly');
  const parameter = isJson(value.typeParam) ? value.typeParam : {};
  const as = value.nameType ? ` as ${renderType(value.nameType)}` : '';
  return `{ ${readonly && `${readonly} `}[${text(parameter.name)} in ${
    renderType(parameter.constraint)
  }${as}]${sign(value.optional, '?')}: ${renderType(value.tsType)} }`;
}

function renderTypeArguments(value: unknown): string {
  const types = list(value);
  return types.length ? `<${types.map(renderType).join(', ')}>` : '';
}

function renderTypeParameter(parameter: unknown): string {
  if (!isJson(parameter)) return 'T';
  const constraint = parameter.constraint ? ` extends ${renderType(parameter.constraint)}` : '';
  const fallback = parameter.default ? ` = ${renderType(parameter.default)}` : '';
  return `${text(parameter.name)}${constraint}${fallback}`;
}

function renderTypeParameters(value: unknown): string {
  const names = list(value).map(renderTypeParameter);
  return names.length ? `<${names.join(', ')}>` : '';
}

/** Name of a parameter. A destructured one has none, so it gets the name of its `@param` tag. */
export function parameterName(
  parameter: Json,
  index: number,
  tags: readonly string[] = [],
): string {
  const inner = isJson(parameter.left)
    ? parameter.left
    : isJson(parameter.arg)
    ? parameter.arg
    : parameter;
  return text(inner.name) || tags[index] ||
    (inner.kind === 'object' ? 'options' : `arg${index + 1}`);
}

/** The parameter without its default value, which `deno doc` puts around it. */
export function parameterType(parameter: Json): unknown {
  if (isJson(parameter.left)) return parameter.tsType ?? parameter.left.tsType;
  if (isJson(parameter.arg)) return parameter.tsType ?? parameter.arg.tsType;
  return parameter.tsType;
}

export function isOptional(parameter: Json): boolean {
  return parameter.kind === 'assign' || parameter.kind === 'rest' || parameter.optional === true;
}

export function renderParameters(value: unknown, tags: readonly string[] = []): readonly string[] {
  return list(value).map((parameter, index) => {
    const rest = parameter.kind === 'rest';
    const type = parameterType(parameter);
    return `${rest ? '...' : ''}${parameterName(parameter, index, tags)}` +
      `${!rest && isOptional(parameter) ? '?' : ''}${type ? `: ${renderType(type)}` : ''}`;
  });
}

/** The members of an interface, a class or a type in braces, one text for each. */
export function renderMembers(definition: Json): readonly string[] {
  return [
    ...list(definition.callSignatures).map((form) => renderCall('', form)),
    ...list(definition.indexSignatures).map((form) =>
      `${form.readonly ? 'readonly ' : ''}[${renderParameters(form.params).join(', ')}]: ${
        renderType(form.tsType)
      }`
    ),
    ...list(definition.properties).map((property) =>
      `${property.isStatic ? 'static ' : ''}${property.readonly ? 'readonly ' : ''}${
        memberName(property)
      }${property.optional ? '?' : ''}: ${renderType(property.tsType)}`
    ),
    ...list(definition.methods).map(renderMethod),
  ];
}

/** A method of an interface or a class. The first keeps its parts beside its name. */
export function renderMethod(method: Json): string {
  const form = isJson(method.functionDef) ? method.functionDef : method;
  const prefix = `${method.isStatic ? 'static ' : ''}${
    method.kind === 'getter' ? 'get ' : method.kind === 'setter' ? 'set ' : ''
  }`;
  return renderCall(`${prefix}${memberName(method)}${method.optional ? '?' : ''}`, form);
}

export function memberName(member: Json): string {
  const name = text(member.name);
  if (member.computed && !name.startsWith('[')) return `[${name}]`;
  return /^[\w$#[]/.test(name) && !/[^\w$#[\].]/.test(name) ? name : `'${name}'`;
}

function renderCall(name: string, form: Json): string {
  const result = form.returnType ?? form.tsType;
  return `${name}${renderTypeParameters(form.typeParams)}(${
    renderParameters(form.params).join(', ')
  })${result ? `: ${renderType(result)}` : ''}`;
}

function inBraces(members: readonly string[]): string {
  return members.length ? `{ ${members.join('; ')} }` : '{}';
}

/** Write one declaration. A long one gets a line for each parameter, type parameter or member. */
export function renderSignature(
  name: string,
  declaration: Json,
  tags: readonly string[] = [],
): string {
  const definition = isJson(declaration.def) ? declaration.def : {};
  const types = list(definition.typeParams).map(renderTypeParameter);
  const generics = types.length ? fold('<', types, '>') : '';
  const extend = (word: string, value: unknown) => {
    const names = (Array.isArray(value) ? value : value ? [value] : [])
      .map((entry) => typeof entry === 'string' ? entry : renderType(entry));
    return names.length ? ` ${word} ${names.join(', ')}` : '';
  };
  switch (declaration.kind) {
    case 'function': {
      const start = `${definition.isAsync ? 'async ' : ''}function ${name}${generics}`;
      const parameters = renderParameters(definition.params, tags);
      const end = `): ${renderType(definition.returnType)};`;
      const line = `${start}(${parameters.join(', ')}${end}`;
      return isShort(line) || parameters.length === 0
        ? line
        : `${start}(\n${parameters.map((parameter) => `  ${parameter},\n`).join('')}${end}`;
    }
    case 'variable':
      return `${text(definition.kind) || 'const'} ${name}: ${renderType(definition.tsType)};`;
    case 'typeAlias':
      return renderAlias(name + generics, definition.tsType);
    case 'interface':
      return `interface ${name}${generics}${extend('extends', definition.extends)} ${
        block(renderMembers(definition))
      }`;
    case 'class': {
      const constructors = list(definition.constructors).map((form) =>
        `constructor(${renderParameters(form.params).join(', ')})`
      );
      return `${definition.isAbstract ? 'abstract ' : ''}class ${name}${generics}${
        extend('extends', definition.extends)
      }${extend('implements', definition.implements)} ${
        block([...constructors, ...renderMembers(withoutPrivate(definition))])
      }`;
    }
    case 'enum':
      return `enum ${name} ${block(list(definition.members).map(({ name }) => text(name)), ',')}`;
    default:
      return `${text(declaration.kind) || 'const'} ${name};`;
  }
}

/** A class without the members that a user of the class cannot call. */
export function withoutPrivate(definition: Json): Json {
  const isPublic = (member: Json) =>
    member.accessibility !== 'private' && !text(member.name).startsWith('#');
  return {
    ...definition,
    properties: list(definition.properties).filter(isPublic),
    methods: list(definition.methods).filter(isPublic),
  };
}

function renderAlias(name: string, type: unknown): string {
  const line = `type ${name} = ${renderType(type)};`;
  if (isShort(line) || !isJson(type)) return line;
  if (type.kind === 'union') {
    return `type ${name} =\n${
      list(type.value).map((part) => `  | ${renderOperand(part)}`).join('\n')
    };`;
  }
  if (type.kind === 'typeLiteral' && isJson(type.value)) {
    return `type ${name} = ${block(renderMembers(type.value))};`;
  }
  return line;
}

function block(members: readonly string[], end = ';'): string {
  return members.length ? `{\n${members.map((member) => `  ${member}${end}\n`).join('')}}` : '{}';
}

function fold(open: string, parts: readonly string[], close: string): string {
  const line = `${open}${parts.join(', ')}${close}`;
  return isShort(line) ? line : `${open}\n${parts.map((part) => `  ${part},\n`).join('')}${close}`;
}

function isShort(line: string): boolean {
  return line.length <= LINE_LIMIT && !line.includes('\n');
}
