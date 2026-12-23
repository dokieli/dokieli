/*!
Copyright 2012-2026 Sarven Capadisli <https://csarven.ca/>
Copyright 2023-2026 Virginia Balseiro <https://virginiabalseiro.com/>

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import rdf from 'rdf-ext';
import Config from '../src/config.js';
import { getGraphTypes, getResourceGraph, isActorType } from '../src/graph.js';
import { stripFragmentFromString } from '../src/uri.js';

const ns = Config.ns;

function isAgent(graph, iri) {
  const node = graph.node(rdf.namedNode(iri));
  return node.out(ns.solid.oidcIssuer).values.length > 0 || getGraphTypes(node).some(isActorType);
}

export async function getProfileSubject(href) {
  const url = stripFragmentFromString(href);
  await Config.AuthReady;
  const graph = await getResourceGraph(url, { 'Accept': 'text/turtle, application/ld+json' }, { noCache: true, noProxy: true })
    .then(({ graph }) => graph)
    .catch(() => undefined);
  if (!graph) return;

  const candidates = new Set(href !== url ? [href] : []);
  graph.node(rdf.namedNode(url)).out(ns.foaf.primaryTopic).values.forEach(iri => candidates.add(iri));
  for (const { subject } of graph.dataset) {
    if (subject.termType === 'NamedNode' && subject.value.startsWith(`${url}#`)) candidates.add(subject.value);
  }
  return [...candidates].find(iri => isAgent(graph, iri));
}
