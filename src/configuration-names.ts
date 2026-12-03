export interface ConfigurationName {
  readonly name: string;
  readonly kind: "environment" | "flag";
  readonly line: number;
}

export function configurationNames(_path: string, _text: string): readonly ConfigurationName[] {
  return [];
}
