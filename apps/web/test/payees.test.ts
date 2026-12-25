import { describe, expect, it } from 'vitest'
import { readList } from '../src/lib/payees.js'

const ADA = 'GCHMZERTIRENWY5X27ZUD4EJOSZRMGGS5C52DIJYWMT4U3ZZW66AM6DT'
const read = (text: string) => readList(text).map((p) => [p.name, p.to, p.amount])

describe('a pasted list of people to pay', () => {
  it('finds the amount by its heading, not the payee', () => {
    expect(read(`Payee,Address,Amount\nAda,${ADA},12.50`)).toEqual([['Ada', ADA, '12.50']])
    expect(read(`Name\tPay\tWallet\nAda\t$1,200.50\t${ADA}`)).toEqual([['Ada', ADA, '1200.50']])
  })

  it('leaves an amount that could mean two things for the owner to fill in', () => {
    for (const said of ['12,50', '1.200,00', '1.200'])
      expect(read(`Ada;${ADA};${said}`)).toEqual([['Ada', ADA, '']])
    expect(read(`Ada,${ADA},12,50`)).toEqual([['Ada', ADA, '']])
    expect(read(`Ada,${ADA},1,200.00`)).toEqual([['Ada', ADA, '']])
  })

  it('reads plain rows in any order, with or without other columns', () => {
    expect(read(`${ADA},12.50,Ada`)).toEqual([['Ada', ADA, '12.50']])
    expect(read(`Name,Address,Amount,Staff no\nAda,${ADA},12,1042`)).toEqual([
      ['Ada, 1042', ADA, '12'],
    ])
  })
})
