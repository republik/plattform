import { css } from 'glamor'
import { useState, useEffect } from 'react'
import compose from 'lodash/flowRight'
import { useColorContext } from '@project-r/styleguide'

import withT from '@/lib/withT'

import { withNotificationCount } from './enhancers'
import { containsUnread } from './index'

const styles = {
  unreadNotifications: css({
    display: 'block',
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    backgroundColor: 'red',
    top: -2,
    right: -2,
    pointerEvents: 'none',
  }),
}

export default compose(
  withT,
  withNotificationCount,
)(({ countData: { notifications, refetch } }) => {
  const [hasUnread, setUnread] = useState(containsUnread(notifications))
  useEffect(() => {
    setUnread(containsUnread(notifications))
  }, [notifications])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) {
        refetch()
      }
    }
    window.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [refetch])
  const [colorScheme] = useColorContext()

  return (
    <span
      {...(hasUnread && styles.unreadNotifications)}
      {...colorScheme.set('borderColor', 'default')}
    ></span>
  )
})
