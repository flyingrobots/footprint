import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const ajv = new Ajv2020({ strict: false });
addFormats(ajv);

const validators = {
  uri: ajv.compile({ type: "string", format: "uri" }),
  "date-time": ajv.compile({ type: "string", format: "date-time" }),
};

export function checkFormat(format: keyof typeof validators, value: string): boolean {
  return validators[format](value);
}
