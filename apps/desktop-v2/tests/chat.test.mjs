import test from 'node:test'
import assert from 'node:assert/strict'
import { canSend, chatTransport, initialChat, openChat } from '../src/chat.ts'

const ready = { ...initialChat, connection:'ready', revision:0 }
const user = { role:'user', text:'测试消息' }
const generating = { ...ready, busy:true, revision:1, messages:[user] }
const partial = { ...generating, revision:2, messages:[user,{role:'assistant', text:'第一段'}] }

test('focus refresh reads the current status without resending or probing', async () => {
  const calls = []
  const states = []
  const reader = openChat(async action => {
    calls.push(action)
    return {...initialChat, revision:calls.length, connection:calls.length === 1 ? 'offline' : 'ready'}
  }, state => states.push(state.connection))
  await reader.start()
  await reader.refresh()
  reader.dispose()
  await reader.refresh()
  assert.deepEqual(calls, ['state','state'])
  assert.deepEqual(states, ['offline','ready'])
})

test('preview keeps only the current pet’s scratch pad across bubble mounts', async () => {
  const preview = chatTransport()
  const changes = []
  const first = openChat(preview, state => changes.push(state))
  await first.start()
  assert.equal(changes[0].connection, 'local')
  assert.equal(await first.run('send','   '), false)
  assert.equal(await first.run('send', '  测试消息  '), true)
  first.dispose()
  const next = openChat(preview, state => changes.push(state))
  await next.start()
  assert.deepEqual(changes.at(-1).messages, [user])
  assert.deepEqual((await chatTransport()('state', '')).messages, [])
  await next.run('clear')
  assert.deepEqual(changes.at(-1).messages, [])
  next.dispose()
})

test('unknown probes once, polls connecting and stops reading at ready', {timeout:2000}, async () => {
  const calls = []
  const snapshots = [
    {...initialChat, revision:0},
    {...ready, revision:1, connection:'connecting'},
    {...ready, revision:1, connection:'connecting'},
    {...ready, revision:2},
  ]
  const transport = chatTransport({async invoke(cmd, args) {
    calls.push([cmd, args.action, args.text])
    return snapshots.shift()
  }})
  const {promise, resolve} = Promise.withResolvers()
  const revisions = []
  const reader = openChat(transport, state => {
    revisions.push(state.revision)
    if (state.connection === 'ready') resolve()
  })
  await reader.start()
  assert.equal(await reader.run('send','留在输入框'), false)
  await promise
  await new Promise(done => setTimeout(done, 155))
  reader.dispose()
  assert.deepEqual(revisions,[0,1,2])
  assert.deepEqual(calls, ['state','probe','state','state'].map(action => ['chat_action', action, '']))
})

test('reopening an active pet restores partial text, other pets are not sent any identifiers or content', {timeout:2000}, async () => {
  const calls = []
  const {promise, resolve} = Promise.withResolvers()
  const reader = openChat(chatTransport({ async invoke(cmd, args) {
    calls.push([cmd, args])
    return calls.length === 1 ? partial : {
      ...partial, revision:3, busy:false, messages:[user, {role:'assistant', text:'第一段，第二段'}],
    }
  }}), state => {
    if (!state.busy) resolve(state)
  })
  await reader.start()
  assert.equal(await reader.run('send','下一句'), false)
  const restored = await promise
  reader.dispose()
  assert.equal(restored.messages.at(-1).text, '第一段，第二段')
  assert.deepEqual(calls, Array(2).fill(['chat_action',{action:'state',text:''}]))
})

test('late poll cannot undo stop and clear, or leak a draft through control arguments', {timeout:2000}, async () => {
  const {promise:poll, resolve:startPoll} = Promise.withResolvers()
  const {promise:late, resolve:finishPoll} = Promise.withResolvers()
  const calls = []
  const changes = []
  const reader = openChat(async (action, text) => {
    calls.push([action,text])
    if (action === 'state') {
      if (calls.length === 1) return ready
      startPoll()
      return late
    }
    if (action === 'send') return generating
    if (action === 'stop') return {...partial, revision:3, busy:false}
    return {...ready, revision:4}
  }, state => changes.push(state))
  await reader.start()
  const sent = reader.run('send',user.text)
  assert.equal(await reader.run('send',user.text), false)
  await sent
  await poll
  await reader.run('stop','草稿')
  await reader.run('clear','草稿')
  finishPoll(partial)
  await new Promise(done => setTimeout(done, 0))
  reader.dispose()
  assert.deepEqual(changes.map(s => s.revision), [0,1,3,4])
  assert.deepEqual(changes.at(-1).messages, [])
  assert.deepEqual(calls,[['state',''],['send',user.text],['state',''],['stop',''],['clear','']])
})

test('offline retry probes without replaying text, rejected turns remain editable', async () => {
  const calls = []
  const changes = []
  const reader = openChat(async (action,text) => {
    calls.push([action,text])
    if (action === 'state') return {...ready, connection:'offline', error:'连接中断'}
    if (action === 'probe') return {...ready, revision:1}
    throw 'Jetson 正在处理另一项请求，请稍后重试。'
  }, state => changes.push(state))
  await reader.start()
  assert.equal(await reader.run('send',user.text), false)
  await reader.run('probe',user.text)
  assert.equal(await reader.run('send',user.text), false)
  reader.dispose()
  assert.equal(canSend(changes.at(-1)), true)
  assert.match(changes.at(-1).error,/另一项请求/)
  assert.deepEqual(calls,[['state',''],['probe',''],['send',user.text]])
})

test('a lost send acknowledgement requires reconciliation, never automatic replay', async () => {
  const changes = []
  const calls = []
  const reader = openChat(async action => {
    calls.push(action)
    if (action === 'send') throw new Error('delivery unknown')
    return calls.length === 1 ? ready : partial
  }, state => changes.push(state))
  await reader.start()
  assert.equal(await reader.run('send',user.text), false)
  assert.equal(changes.at(-1).connection, 'offline')
  await reader.run('probe')
  reader.dispose()
  assert.deepEqual(calls, ['state','send','state'])
  assert.deepEqual(changes.at(-1), partial)
})

test('closing a bubble discards outstanding reads without cancelling the owner’s turn', async () => {
  const {promise,resolve} = Promise.withResolvers()
  const calls = []
  const changes = []
  const reader = openChat(async action => {
    calls.push(action)
    return promise
  }, state => changes.push(state))
  const started = reader.start()
  reader.dispose()
  resolve(partial)
  await started
  assert.deepEqual(changes,[])
  assert.deepEqual(calls,['state'])
})

test('preview transport increments epoch on clear and supports compact action safely', async () => {
  const preview = chatTransport()
  const changes = []
  const reader = openChat(preview, state => changes.push(state))
  await reader.start()
  assert.equal(changes.at(-1).epoch, 0)
  assert.equal(await reader.run('send', '你好'), true)
  assert.equal(await reader.run('compact'), true)
  assert.equal(await reader.run('clear'), true)
  assert.equal(changes.at(-1).epoch, 1)
  assert.deepEqual(changes.at(-1).messages, [])
  reader.dispose()
})
