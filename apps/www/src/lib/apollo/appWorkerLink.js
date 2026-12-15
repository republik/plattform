import { ApolloLink, Observable } from '@apollo/client'
import { postMessage } from '../withInNativeApp'
import { v4 as uuid } from 'uuid'
import { parseJSONObject } from '../safeJSON'

// Apollo link implementation to resolve queries and mutations via app worker
class PromiseWorkerLink extends ApolloLink {
  constructor() {
    super()
    this.callbacks = {}
    this.onMessage = this.onMessage.bind(this)
    this.postMessage = this.postMessage.bind(this)

    document.addEventListener('message', this.onMessage)
  }

  onMessage(event) {
    const operation = parseJSONObject(event.data)

    // Ignore all non graphql events
    if (operation.type !== 'graphql') return

    const callback = this.callbacks[operation.id]

    if (callback) {
      callback(operation.payload)

      delete this.callbacks[operation.id]
    } else {
      postMessage({
        type: 'warning',
        data: {
          error: 'Unknown operation id',
          id: operation.id,
          operation,
        },
      })
    }
  }

  postMessage(id, operation) {
    return new Promise((resolve, reject) => {
      this.callbacks[id] = (result) => {
        resolve(result)
      }

      postMessage({
        type: 'graphql',
        data: { id, payload: operation },
      })
    })
  }

  request(operation) {
    const id = uuid()

    return new Observable((observer) => {
      // Sends operation to be processed in app "worker"
      this.postMessage(id, operation).then((response) => {
        observer.next(response)
        observer.complete()
      })
    })
  }
}

// Create app worker link instance
// Resolves queries and mutations via the app worker. Subscriptions are not supported.
export const createAppWorkerLink = () => new PromiseWorkerLink()
