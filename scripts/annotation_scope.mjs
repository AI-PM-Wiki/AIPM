// Compare the annotation panel's outer statements using the service's TypeScript parser.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const require = createRequire(new URL('../aipm-server/annotation-server/package.json', import.meta.url));
const ts = require('typescript');
const presentation = new Set([
  'annotationByline', 'authorNode', 'avatarOf', 'commentHead', 'displayAuthor', 'initialOf',
  'itemActions', 'loginOf', 'nameOf', 'profileUrl', 'quoteContext', 'quoteInk',
  'quoteSurrounding', 'renderCommentItem', 'renderItem', 'shownQuote', 'smartAvatar',
]);

const sensitive = new Set([
  'store', 'localStorage', 'sessionStorage', 'fetch', 'XMLHttpRequest', 'sendBeacon',
  'submitEditor', 'submitAnnotation', 'postReply', 'changeVisibility', 'uploadLocal',
  'loginForDraft', 'maybeRestoreDraft', 'showLoginConsent', 'askAssistant',
]);

function touchesService(node) {
  if (ts.isIdentifier(node)) {
    if (sensitive.has(node.text) || node.text.startsWith('__aipm')) return true;
    if (node.text === 'auth') {
      const access = node.parent;
      return !ts.isPropertyAccessExpression(access) || !['user', 'isLoggedIn'].includes(access.name.text);
    }
  }
  return ts.forEachChild(node, touchesService);
}

function panel(source) {
  const file = ts.createSourceFile('annotation.js', source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length || file.statements.length !== 1) return null;
  const call = file.statements[0].expression;
  if (!call || !ts.isCallExpression(call) || !ts.isParenthesizedExpression(call.expression)) return null;
  const fn = call.expression.expression;
  if (!ts.isFunctionExpression(fn)) return null;
  const body = fn.body;
  const shared = [source.slice(0, body.getStart()), source.slice(body.end)];
  for (const statement of body.statements) {
    if (ts.isFunctionDeclaration(statement) && presentation.has(statement.name?.text) &&
        !touchesService(statement)) continue;
    if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1) {
      const { name, initializer } = statement.declarationList.declarations[0];
      if (name.text === 'ICON' && initializer && ts.isObjectLiteralExpression(initializer) &&
          initializer.properties.every(p => ts.isPropertyAssignment(p) &&
            ts.isIdentifier(p.name) && ts.isStringLiteral(p.initializer))) continue;
    }
    shared.push(statement.getText(file));
  }
  return shared;
}

const [before, after] = JSON.parse(readFileSync(0, 'utf8')).map(panel);
console.log(before && after && isDeepStrictEqual(before, after) ? 'presentation' : 'shared');
