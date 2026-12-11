import { describe, it, expect } from 'vitest'
import {
  mapEnviaStatus,
  guessStatusFromText,
  parseCarrierDate,
  buildTrackingUrl,
  normalizeTrackingTemplate,
} from '../../src/services/shipping-status.js'

describe('mapEnviaStatus', () => {
  it.each([
    ['Created', 'LABEL_CREATED'],
    ['Picked Up', 'PICKED_UP'],
    ['Shipped', 'IN_TRANSIT'],
    ['Out for Delivery', 'OUT_FOR_DELIVERY'],
    ['Delivered', 'DELIVERED'],
    ['Returned', 'RETURNED'],
    ['Address error', 'EXCEPTION'],
    ['2 delivery attempts', 'EXCEPTION'],
  ])('%s → %s', (input, expected) => {
    expect(mapEnviaStatus(input)).toBe(expected)
  })

  it('un estado desconocido cuenta como en camino; vacío → null', () => {
    expect(mapEnviaStatus('Algo nuevo')).toBe('IN_TRANSIT')
    expect(mapEnviaStatus('')).toBeNull()
    expect(mapEnviaStatus(undefined)).toBeNull()
  })
})

describe('guessStatusFromText', () => {
  it.each([
    ['ENTREGADO A DESTINATARIO', 'DELIVERED'],
    ['En reparto', 'OUT_FOR_DELIVERY'],
    ['Envío recogido en origen', 'PICKED_UP'],
    ['Devuelto al remitente', 'RETURNED'],
    ['No entregado: dirección errada', 'EXCEPTION'],
    ['En centro de distribución Bogotá', 'OUT_FOR_DELIVERY'],
    ['Viajando a ciudad destino', 'IN_TRANSIT'],
  ])('%s → %s', (input, expected) => {
    expect(guessStatusFromText(input)).toBe(expected)
  })
})

describe('parseCarrierDate', () => {
  it('lee "YYYY-MM-DD HH:MM:SS" en hora de Colombia', () => {
    expect(parseCarrierDate('2026-11-17 20:00:00').toISOString()).toBe('2026-11-18T01:00:00.000Z')
  })
  it('acepta ISO y rechaza basura', () => {
    expect(parseCarrierDate('2026-12-01T10:00:00Z').toISOString()).toBe('2026-12-01T10:00:00.000Z')
    expect(parseCarrierDate('mañana')).toBeNull()
    expect(parseCarrierDate(null)).toBeNull()
  })
})

describe('enlace de rastreo', () => {
  it('reemplaza {guia} y la codifica', () => {
    expect(buildTrackingUrl('https://x.co/rastreo?guia={guia}', 'AB 12')).toBe('https://x.co/rastreo?guia=AB%2012')
  })
  it('sin {guia} devuelve la página tal cual; sin plantilla, null', () => {
    expect(buildTrackingUrl('https://www.interrapidisimo.com/', '123')).toBe('https://www.interrapidisimo.com/')
    expect(buildTrackingUrl(null, '123')).toBeNull()
  })
  it('la plantilla debe ser https y conserva {guia}', () => {
    expect(normalizeTrackingTemplate(' https://x.co/r/{guia} ')).toBe('https://x.co/r/{guia}')
    expect(normalizeTrackingTemplate('')).toBeNull()
    expect(() => normalizeTrackingTemplate('http://x.co')).toThrow(/https/)
    expect(() => normalizeTrackingTemplate('javascript:alert(1)')).toThrow()
    expect(() => normalizeTrackingTemplate('no es url')).toThrow()
  })
})
