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

export const Templates = {
  article: 'http://schema.org/Article',
  slideshow: 'http://purl.org/ontology/bibo/Slideshow',
  'curriculum-vitae': 'http://w3id.org/roh#CurriculumVitae',
  specification: 'http://usefulinc.com/ns/doap#Specification',
  questionnaire: 'http://schema.org/Question'
};

export const templateOf = types => Object.keys(Templates).find(name => name !== 'article' && types?.includes(Templates[name])) || (types?.includes(Templates.article) ? 'article' : undefined);
