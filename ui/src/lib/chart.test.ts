import { describe, expect, it } from 'vitest';
import { emptyChart, fillSample, freeSlot, laneValue, lastValue, MAX_ROWS, pushSample, resetColumn, smoothColumn } from './chart';
import { buildRows, createConverterTextParser, type Grid } from './registers';
import type { DecodedValue } from './types';

describe('histórico do gráfico', () => {
  it('grava amostras e começa série nova com lacunas no passado', () => {
    const data = emptyChart();
    pushSample(data, 1000, new Map([[10, 1]]), [10]);
    pushSample(data, 2000, new Map([[10, 2], [11, 5]]), [10, 11]);
    expect(data.t).toEqual([1000, 2000]);
    expect(data.cols.get(10)).toEqual([1, 2]);
    expect(data.cols.get(11)).toEqual([null, 5]);
  });

  it('instante repetido ou para trás vira +1 (X crescente)', () => {
    const data = emptyChart();
    expect(pushSample(data, 1000, new Map(), [1])).toBe(1000);
    expect(pushSample(data, 1000, new Map(), [1])).toBe(1001);
    expect(pushSample(data, 900, new Map(), [1])).toBe(1002);
  });

  it('preenche depois o valor do converter na linha certa, mesmo fora de ordem', () => {
    const data = emptyChart();
    const a = pushSample(data, 1000, new Map([[5, null]]), [5]);
    const b = pushSample(data, 1050, new Map([[5, null]]), [5]);
    expect(fillSample(data, b, 5, 20)).toBe(true);
    expect(fillSample(data, a, 5, 10)).toBe(true);
    expect(data.cols.get(5)).toEqual([10, 20]);
    expect(fillSample(data, 999, 5, 1)).toBe(false);
    expect(fillSample(data, a, 6, 1)).toBe(false);
  });

  it('corta o histórico no limite', () => {
    const data = emptyChart();
    for (let i = 0; i < MAX_ROWS * 1.05 + 1; i++) pushSample(data, i, new Map([[1, i]]), [1]);
    expect(data.t.length).toBe(MAX_ROWS);
    expect(data.cols.get(1)![0]).toBe(data.t[0]);
  });

  it('formato trocado zera a série; cores livres; último valor; faixas de bobina', () => {
    const data = emptyChart();
    pushSample(data, 1, new Map([[1, 3]]), [1]);
    resetColumn(data, 1);
    expect(data.cols.get(1)).toEqual([null]);
    expect(freeSlot([0, 1, 3])).toBe(2);
    expect(freeSlot([0, 1, 2, 3, 4, 5, 6, 7])).toBeNull();
    expect(lastValue([1, 2, null])).toBe(2);
    expect(lastValue([null])).toBeNull();
    expect([laneValue(2, 1), laneValue(2, 0), laneValue(0, null)]).toEqual([2.8, 2, null]);
  });
});

describe('suavização do traçado', () => {
  it('transforma patamares curtos em rampa sem modificar as amostras', () => {
    const readings = [0, 0, 0, 100, 100, 100, 200, 200, 200];
    const line = smoothColumn(readings);
    expect(line.every((v, i) => i === 0 || v! > line[i - 1]!)).toBe(true);
    expect(line[4]).toBeCloseTo(100);
    expect(readings).toEqual([0, 0, 0, 100, 100, 100, 200, 200, 200]);
  });

  it('preserva lacunas, níveis constantes e segmentos com só um ou dois pontos', () => {
    const readings = [null, 25, 25, 25, null, 90, null, -10, 10, null];
    const line = smoothColumn(readings);
    for (const i of [1, 2, 3]) expect(line[i]).toBeCloseTo(25);
    expect(line.slice(4)).toEqual(readings.slice(4));
    expect(line[0]).toBeNull();
  });
});

describe('valor numérico das células', () => {
  const grid = (over: Partial<Grid>): Grid => ({
    start: 0, count: 3, bits: false, write: false, defaultBase: 'dec', defaultEndian: 0,
    formats: {}, endians: {}, values: [], valid: true, ...over,
  });
  const nums = (g: Grid) => buildRows(g)[0].cells.slice(0, g.count).map((c) => c.num);

  it('é o mesmo número em Dec, Hex e Bin; com sinal quando a tabela mostra com sinal', () => {
    expect(nums(grid({ values: [0xffff, 10, 255], formats: { 1: 'hex', 2: 'bin' } }))).toEqual([65535, 10, 255]);
    expect(nums(grid({ values: [0xffff, 10, 255], defaultBase: 'int' }))).toEqual([-1, 10, 255]);
  });

  it('float usa os dois registradores; continuação e erro não têm número', () => {
    expect(nums(grid({ values: [0x3f80, 0, 7], formats: { 0: 'float' } }))).toEqual([1, undefined, 7]);
    expect(nums(grid({ values: [], valid: false }))).toEqual([undefined, undefined, undefined]);
  });

  it('usa o número do Lua mesmo quando o texto seria lido como milhares', () => {
    const conv = (value: DecodedValue) => nums(grid({ count: 1, values: [1], converters: { 0: 'c' }, sizes: { c: 1 }, converted: { 0: { value } } }))[0];
    expect(conv({ text: '1.234', number: 1.234 })).toBe(1.234);
    expect(conv({ text: '21,5' })).toBe(21.5);
    expect(conv({ text: 'RUN|ALARM' })).toBeUndefined();
  });

  it('bobinas: 0 ou 1', () => {
    expect(nums(grid({ bits: true, values: [1, 0, 1] }))).toEqual([1, 0, 1]);
  });
});

describe('separadores dos números que chegam como texto', () => {
  it('respeita a ordem dos separadores do sistema e aceita decimais sem agrupamento', () => {
    const pt = createConverterTextParser('pt-BR');
    const en = createConverterTextParser('en-US');
    expect(pt('1.234,56')).toBe(1234.56);
    expect(en('1,234.56')).toBe(1234.56);
    expect(pt('1.234')).toBe(1234);
    expect(en('1.234')).toBe(1.234);
    expect(pt('21.5')).toBe(21.5);
    expect(en('21,5')).toBe(21.5);
    expect(pt(' -1.234,5e-2 ')).toBe(-12.345);
    expect(en('1e+20')).toBe(1e20);
  });

  it('respeita agrupamentos com espaços e de tamanhos diferentes', () => {
    expect(createConverterTextParser('fr-FR')('1\u202f234,56')).toBe(1234.56);
    expect(createConverterTextParser('hi-IN')('12,34,567.89')).toBe(1234567.89);
  });

  it('recusa texto, números não finitos e agrupamento malformado', () => {
    const pt = createConverterTextParser('pt-BR');
    for (const bad of ['', 'inf', '0xFF', '1e999', '21,5 °C', '12.34,56', '1,234.56', '1,2,3', '1.234,5.6']) {
      expect(pt(bad)).toBeNull();
    }
  });
});
