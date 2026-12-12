import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { API } from 'typescript/unstable/sync';
import * as ts from 'typescript/unstable/ast';

export function inventory() {
  const declared = { receive: new Set<string>(), send: new Set<string>() };
  const actual = { receive: new Set<string>(), send: new Set<string>() };

  function visit(node: ts.Node): void {
    if (ts.isInterfaceDeclaration(node)) {
      const name = node.name.text;
      if (name === 'ClientEvents' || name === 'ServerEvents') {
        const events = name === 'ClientEvents' ? declared.receive : declared.send;
        for (const member of node.members) {
          assert(ts.isPropertySignatureDeclaration(member) || ts.isMethodSignatureDeclaration(member));
          assert(ts.isStringLiteral(member.name) || ts.isIdentifier(member.name));
          events.add(member.name.text);
        }
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { name, expression } = node.expression;
      const inbound = name.text === 'on' && ts.isIdentifier(expression) && expression.text === 'socket';
      if (inbound || name.text === 'emit') {
        const event = node.arguments[0];
        assert(event && (ts.isStringLiteral(event) || ts.isNoSubstitutionTemplateLiteral(event)),
          'Evento dinámico. Revisar inventario de Socket.IO');
        if (!inbound || !['disconnect', 'disconnecting'].includes(event.text)) {
          (inbound ? actual.receive : actual.send).add(event.text);
        }
      }
    }
    node.forEachChild(visit);
  }

  const api = new API();
  try {
    const config = resolve('tsconfig.build.json');
    const project = api.updateSnapshot({ openProjects: [config] }).getProject(config);
    assert(project);
    for (const file of project.rootFiles) {
      const source = project.program.getSourceFile(file);
      assert(source, file);
      visit(source);
    }
    assert.deepEqual(actual, declared);
    return declared;
  } finally {
    api.close();
  }
}
