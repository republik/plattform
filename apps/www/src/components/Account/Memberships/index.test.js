import { Item } from '../Elements'
import { render, screen } from '@testing-library/react'

// Elements imports `Content` from Frame, which transitively pulls in the whole
// app shell (header, notifications, Sanity teasers and their ESM-only deps).
// Item doesn't use it, so stub it out.
jest.mock('../../Frame', () => ({ Content: () => null }))

describe('/components/Account/index.js', () => {
  it('should should render formatted createdAt', () => {
    // Dates are always shown in Europe/Zurich, so use a fixed instant rather
    // than a local-time Date that depends on the machine's time zone.
    // 2018-01-14T23:00Z is midnight on 15 January in Zurich (CET, UTC+1).
    render(<Item createdAt={new Date('2018-01-14T23:00:00Z')} />)

    expect(
      screen.getByText('Erstellt am 15. Januar 2018 um 00.00'),
    ).toBeTruthy()
  })
})
