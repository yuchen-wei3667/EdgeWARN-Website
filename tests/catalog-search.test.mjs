import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalogIndex } from '@edgewarn/web-utils/net';
import { isEmptyPickerQuery, parsePickerQuery, searchPicker } from '../src/utils/catalogSearch.ts';

test('var: takes one word or a quoted phrase out of the free text', () => {
    assert.deepEqual(parsePickerQuery('hrrr var:cape'), { text: 'hrrr', variable: 'cape' });
    assert.deepEqual(parsePickerQuery('var:"2 m temp" gfs'), { text: 'gfs', variable: '2 m temp' });
    assert.deepEqual(parsePickerQuery('var:"unclosed phrase'), { text: '', variable: 'unclosed phrase' });
    assert.deepEqual(parsePickerQuery('var:wind var:gust'), { text: '', variable: 'wind gust' });
    assert.deepEqual(parsePickerQuery('VAR:Cape'), { text: '', variable: 'Cape' });
    assert.deepEqual(parsePickerQuery('novar:cape'), { text: 'novar:cape', variable: '' }, 'only a word that is var: itself starts a filter');
});

test('a lone letter is dropped while typing, a lone digit stays', () => {
    assert.deepEqual(parsePickerQuery('h'), { text: '', variable: '' });
    assert.ok(isEmptyPickerQuery(parsePickerQuery('  h ')));
    assert.deepEqual(parsePickerQuery('spc day 1'), { text: 'spc day 1', variable: '' });
    assert.ok(isEmptyPickerQuery(parsePickerQuery('var:')));
});

test('searchPicker returns null for an empty box and hits best first otherwise', () => {
    const index = buildCatalogIndex([
        { id: 'a', label: 'Composite Reflectivity', kind: 'radar', variables: ['Reflectivity'] },
        { id: 'b', label: 'Echo Tops', kind: 'radar', keywords: ['reflectivity threshold'], variables: ['Echo Top Height'] },
        { id: 'c', label: 'Surface Temperature', kind: 'obs', variables: ['Temperature'] },
    ]);
    assert.equal(searchPicker(index, ''), null);
    assert.equal(searchPicker(index, 'x'), null);
    assert.deepEqual(searchPicker(index, 'refl').map((hit) => hit.item.id), ['a', 'b']);
    assert.deepEqual(searchPicker(index, 'var:temp').map((hit) => hit.item.id), ['c']);
    assert.deepEqual(searchPicker(index, 'radar var:echo').map((hit) => hit.item.id), ['b']);
});
