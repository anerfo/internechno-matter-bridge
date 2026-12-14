import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOnOffCommand,
  buildSelfLearningCommand,
  buildShutterCommand,
  commandForCode,
  parseCode,
  parseSelfLearningModule,
} from "./protocol.js";

const A1_ON =
  "0,0,6,11125,89,26,0,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,12,4,4,12,12,4,4,12,12,4,1,125,0";
const A1_OFF =
  "0,0,6,11125,89,26,0,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,12,4,4,12,12,4,4,12,4,12,1,125,0";
const C2_ON =
  "0,0,6,11125,89,26,0,4,12,4,12,4,12,12,4,4,12,4,12,4,12,4,12,4,12,12,4,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,12,4,4,12,12,4,4,12,12,4,1,125,0";
const M1_UP =
  "TXP:0,0,5,11125,89,26,0,4,12,4,12,4,12,4,12,4,12,12,4,4,12,12,4,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,4,12,12,4,4,12,12,4,4,12,12,4,4,125,0";

test("parses Intertechno codes", () => {
  assert.deepEqual(parseCode("M1"), { letter: 12, number: 0 });
  assert.deepEqual(parseCode("p16"), { letter: 15, number: 15 });
});

test("rejects invalid codes", () => {
  assert.throws(() => parseCode("Q1"));
  assert.throws(() => parseCode("A0"));
  assert.throws(() => parseCode("A17"));
});

test("builds the on/off switch protocol", () => {
  assert.equal(buildOnOffCommand(0, 0, true), A1_ON);
  assert.equal(buildOnOffCommand(0, 0, false), A1_OFF);
  assert.equal(buildOnOffCommand(2, 1, true), C2_ON);
});

test("maps codes 10 to 16 correctly", () => {
  assert.equal(commandForCode("A10", true), buildOnOffCommand(0, 9, true));
  assert.equal(commandForCode("P16", false), buildOnOffCommand(15, 15, false));
});

test("builds self-learning commands", () => {
  const itgwModule1On =
    "0,0,6,0,256,67,0,1,10,1,1,1,5,1,1,1,5,1,5,1,1,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,5,1,1,1,5,1,1,1,1,1,5,1,5,1,1,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,39,0";
  const itgwModule2Off =
    "0,0,6,0,256,67,0,1,10,1,1,1,5,1,1,1,5,1,5,1,1,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,5,1,1,1,5,1,1,1,1,1,5,1,5,1,1,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,5,1,1,1,1,1,5,1,1,1,5,1,1,1,5,1,39,0";
  assert.equal(buildSelfLearningCommand("itgw", 1, true), itgwModule1On);
  assert.equal(buildSelfLearningCommand("itgw", 2, false), itgwModule2Off);
});

test("parses self-learning module numbers", () => {
  assert.equal(parseSelfLearningModule("1"), 1);
  assert.equal(parseSelfLearningModule("16"), 16);
  assert.throws(() => parseSelfLearningModule("0"));
  assert.throws(() => parseSelfLearningModule("17"));
  assert.throws(() => parseSelfLearningModule("A1"));
});

test("builds the CMR-500 shutter protocol", () => {
  assert.equal(buildShutterCommand(12, 0, "up"), M1_UP);
});

test("maps on to up and off to down for switches", () => {
  assert.equal(commandForCode("A1", true), buildOnOffCommand(0, 0, true));
  assert.equal(commandForCode("A1", false), buildOnOffCommand(0, 0, false));
});
