/*!
Copyright 2012-2026 Sarven Capadisli <https://csarven.ca/>
Copyright 2023-2026 Virginia Balseiro <https://virginiabalseiro.com/>

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import Config from '../config.js';
import rdf from 'rdf-ext';
import { addMessageToLog, showActionMessage } from '../doc.js';
import { i18n } from '../i18n.js';
import { getFragmentFromString } from '../uri.js';
import { generateAttributeId } from '../util.js';
import { domSanitize } from '../utils/sanitization.js';

const ns = Config.ns;

export function buttonSubscribeNotificationChannel(nodes, topicResource) {
  //TODO: Consider using typeof selector instead and make sure it is in the markup
  nodes.forEach(subNode => {
    subNode.addEventListener('click', (e) => {
      var button = e.target.closest('button');

      if (button && (button.classList.contains('subscribe') || button.classList.contains('unsubscribe'))) {
        e.preventDefault();
        e.stopPropagation();

        if (!(topicResource in Config.Subscription && 'Connection' in Config.Subscription[topicResource]) && button.classList.contains('subscribe')) {
          var subscription = subNode.querySelector('[rel="notify:subscription"]').getAttribute('resource');
          // console.log(Config.Resource[s.iri().toString()].subscription);
          var channelType = Config.Resource[topicResource]['subscription'][subscription]['channelType'];

          var data = {
            "type": channelType[0],
            "topic": topicResource
          };

          var features = Config.Resource[topicResource]['subscription'][subscription]['feature'];

          if (features && features.length) {
            var d = new Date();
            var startAt = new Date(d.getTime() + 1000);
            var endAt = new Date(startAt.getTime() + 3600000);

            if (features.includes(ns.notify.startAt.value)) {
              data['startAt'] = startAt.toISOString();
            }
            if (features.includes(ns.notify.endAt.value)) {
              data['endAt'] = endAt.toISOString();
            }
            if (features.includes(ns.notify.rate.value)) {
              data['rate'] = "PT10S";
            }
          }

          subscribeToNotificationChannel(subscription, data)
            .then(i => {
              if (Config.Subscription[data.topic] && 'Connection' in Config.Subscription[data.topic]) {
                button.textContent = i18n.t('dialog.notification-subscriptions.unsubscribe.button.textContent');
                button.setAttribute('class', 'unsubscribe');
                button.setAttribute('data-i18n', 'dialog.notification-subscriptions.unsubscribe.button');
              }
            }).catch(e => {
              console.log(e);
            });
        }
        else {
          Config.Subscription[topicResource].Connection.close();
          Config.Subscription[topicResource] = {};
          button.textContent = i18n.t('dialog.notification-subscriptions.subscribe.button.textContent');
          button.setAttribute('class', 'subscribe');
          button.setAttribute('data-i18n', 'dialog.notification-subscriptions.subscribe.button');
        }
      }
    });
  });
}

export function getCommunicationOptions(g, options = {}) {
  var subjectURI = options.subjectURI || g.term.value;
  g = g.node(rdf.namedNode(subjectURI));
// console.log(subjectURI)
  var notificationSubscriptions = getNotificationSubscriptions(g);
  var notificationChannels = getNotificationChannels(g);

  Config.Resource[subjectURI] = Config.Resource[subjectURI] || {};

  if (notificationSubscriptions) {
    Config.Resource[subjectURI]['subscription'] = Config.Resource[subjectURI]['subscription'] || {};
  }

  if (notificationChannels) {
    Config.Resource[subjectURI]['channel'] = Config.Resource[subjectURI]['channel'] || {};
  }

  var nSHTML = [];

  if (notificationSubscriptions) {
    nSHTML.push(`<dl id="notification-subscriptions-${subjectURI}"><dt data-i18n="dialog.notification-subscriptions.dt">${i18n.t('dialog.notification-subscriptions.dt.textContent')}</dt>`);

    notificationSubscriptions.forEach(subscription => {
      var nS = g.node(rdf.namedNode(subscription));
      var channelType = getNotificationChannelTypes(nS);
      var features = getNotificationFeatures(nS);

      Config.Resource[subjectURI]['subscription'][subscription] = {};
      Config.Resource[subjectURI]['subscription'][subscription]['channelType'] = channelType;
      Config.Resource[subjectURI]['subscription'][subscription]['feature'] = features;

      var buttonSubscribe = i18n.t('dialog.notification-subscriptions.subscribe.button.textContent');
      var buttonDataI18n = 'dialog.notification-subscriptions.subscribe.button';
      var buttonSubscribeClass = 'subscribe';

      var topicResource = subjectURI;

      if (Config.Subscription[topicResource] && Config.Subscription[topicResource].Connection) {
        buttonSubscribe = i18n.t('dialog.notification-subscriptions.unsubscribe.button.textContent');
        buttonDataI18n = 'dialog.notification-subscriptions.unsubscribe.button';
        buttonSubscribeClass = 'unsubscribe';
      }

      nSHTML.push(`<dd id="notification-subscription-${subscription}"><details><summary><a href="${subscription}" rel="noopener" target="_blank">${subscription}</a></summary>`);
      nSHTML.push(`<dl rel="notify:subscription" resource="${subscription}">`);
      // nSHTML.push('<dt>Subscription</dt><dd><a href="' + subscription + '" rel="noopener" target="_blank">' + subscription + '</a></dd>');

      var topic = subjectURI;

      if (topic) {
        nSHTML.push(`<dt data-i18n="dialog.notification-subscriptions.topic">${i18n.t('dialog.notification-subscriptions.topic.dt.textContent')}</dt><dd><a href="${topic}" rel="notify:topic nopener" target="_blank">${topic}</a> <button data-i18n="${buttonDataI18n}" id="notification-subscription-${subscription}-button" class="${buttonSubscribeClass}">${buttonSubscribe}</button></dd>`);
      }

      if (channelType) {
        nSHTML.push(`<dt data-i18n="dialog.notification-subscriptions.channel-type">${i18n.t('dialog.notification-subscriptions.channel-type.dt.textContent')}</dt><dd><a href="${channelType}" rel="notify:channelType noopener" target="_blank">${channelType}</a></dd>`);
      }

      if (features) {
        nSHTML.push(`<dt data-i18n="dialog.notification-subscriptions.features">${i18n.t('dialog.notification-subscriptions.features.dt.textContent')}</dt><dd><ul rel="notify:feature">`);

        var nF = [];

        features.forEach(iri => {
          var label, href = iri;

          switch (iri) {
            case ns.notify.startAt.value:
            case ns.notify.endAt.value:
            case ns.notify.state.value:
            case ns.notify.rate.value:
            case ns.notify.accept.value:
              label = getFragmentFromString(iri);
              href = 'https://solidproject.org/TR/2022/notifications-protocol-20221231#notify-' + label;
              break;

            default:
              break;
          }

          nSHTML.push('<li><a href="' + href + '" resource="' + iri + '" rel="noopener" target="_blank">' + label + '</a></li>');
        });

        nSHTML.push('</ul></dd>');
      }

      nSHTML.push('</dl></details></dd>');
    })

    nSHTML.push('</dl>');
  }

  return nSHTML.join('');
}

//https://solidproject.org/TR/notifications-protocol#discovery
export function getNotificationSubscriptions(g) {
  var notifysubscription = g.out(ns.notify.subscription).values;
  return (notifysubscription.length)
    ? notifysubscription
    : undefined
}

export function getNotificationChannels(g) {
  var notifychannel = g.out(ns.notify.channel).values;
  return (notifychannel.length)
    ? notifychannel
    : undefined
}

export function getNotificationChannelTypes(g) {
  var notifychannelType = g.out(ns.notify.channelType).values;
  return (notifychannelType)
    ? notifychannelType
    : undefined
}

export function getNotificationFeatures(g) {
  var notifyfeature = g.out(ns.notify.feature).values;
  return (notifyfeature.length)
    ? notifyfeature
    : undefined
}

//doap:implements <https://solidproject.org/TR/2022/notification-protocol-20221231#subscription-client-subscription-request>
export function subscribeToNotificationChannel(url, data) {
  switch(data.type){
    //doap:implements <https://solidproject.org/TR/websocket-channel-2023>
    case ns.notify.WebSocketChannel2023.value:
      return subscribeToWebSocketChannel(url, data);
  }
}

//doap:implements <https://solidproject.org/TR/2022/notification-protocol-20221231#notification-channel-data-model>
export function subscribeToWebSocketChannel(url, d, options = {}) {
  if (!url || !d.type || !d.topic) { return Promise.reject(); }

  options['contentType'] = options.contentType || 'application/ld+json';

  var data;

  switch (options.contentType) {
    case 'text/turtle':
      data = '<> a <' + d.type  + '> ;\n\
<http://www.w3.org/ns/solid/notifications#topic> <' + d.topic + '> .';
      break;

    default:
    case 'application/ld+json':
      d['@context'] = d['@context'] || ["https://www.w3.org/ns/solid/notification/v1"];
      // d['id'] = d['id'] || '';
      // data['feature'] = '';
      data = JSON.stringify(d);
      break;
  }

// d.topic = 'https://csarven.localhost:8443/foo.html';
  if (Config.Subscription[d.topic] && Config.Subscription[d.topic]['Connection']) {
    Config.Subscription[d.topic]['Connection'].close();
  }

  Config.Subscription[d.topic] = {};
  Config.Subscription[d.topic]['Request'] = d;

// console.log(Config.Subscription)

  data = domSanitize(data);

  return Config.Storage.post(url, '', data, options.contentType, null, options)
    .then(response => {
      return processNotificationSubscriptionResponse(response, d);
    })
    .catch(error => {
        console.error(error);

        let message;

        switch (error.status) {
          case 0:
          case 405:
            message = 'subscription request not allowed.';
            break;
          case 401:
            message = 'you are not authorized.'
            if(!Config.User.IRI){
              message += ' Try signing in.';
            }
            break;
          case 403:
            message = 'you do not have permission to request a subscription.';
            break;
          case 406:
            message = 'representation not acceptable to the user agent.';
            break;
          default:
            // some other reason
            message = error.message;
            break;
        }

        // re-throw, to break out of the promise chain
        throw new Error('Cannot subscribe: ', message);
    })
    .then(data => {
// console.log(data);
// data = {
//   '@context': ['https://www.w3.org/ns/solid/notifications/v1'],
//   'type': 'WebSocketChannel2023',
//   'topic': 'https://csarven.localhost:8443/foo.html',
//   'receiveFrom': 'wss://csarven.localhost:8443/'
// }

      if (!(data.topic in Config.Subscription)) {
        console.log('Config.Subscription[' + data.topic + '] undefined.');
      }
      Config.Subscription[data.topic]['Response'] = data;

      switch (data.type) {
        case 'WebSocketChannel2023': case ns.notify.WebSocketChannel2023.value:
          data.type = ns.notify.WebSocketChannel2023.value;
          return connectToWebSocket(data.receiveFrom, data).then(i => {
            Config.Subscription[data.topic]['Connection'] = i;
            // return Promise.resolve();
          });
      }
    });
}

export function processNotificationSubscriptionResponse(response, d) {
  var cT = response.headers.get('Content-Type');
  var contentType = cT.split(';')[0].toLowerCase().trim();

  var rD = (contentType == 'application/ld+json') ? response.json() : response.text();

  return rD.then(data => {
// console.log(data)
    // return getGraphFromData(data, options).then
    switch (contentType) {
      case 'text/turtle':
        return Promise.reject({'message': 'TODO text/turtle', 'data': data});

      case 'application/ld+json':
        if (data['@context'] && data.type && data.topic) {
          if (d.topic != data.topic) {
            console.log('TODO: topic requested != response');
          }
// console.log(d.type, data)
          //TODO d.type == 'LDNChannel2023' && data.sender
          if ((d.type == 'WebSocketChannel2023' || d.type == ns.notify.WebSocketChannel2023.value) && data.receiveFrom) {
            return Promise.resolve(data);
          }
        }
        else {
          return Promise.reject({'message': 'Missing @context, type, topic(, receiveFrom)', 'data': data})
        }
        break;

      default:
      case 'text/plain':
        return Promise.reject({'message': 'TODO text/plain?', 'data': data});
    }
  });
}

export function processNotificationChannelMessage(data, options) {
// console.log(data);
// console.log(options);
// data = {
//   "@context": [
//     "https://www.w3.org/ns/activitystreams",
//     "https://www.w3.org/ns/solid/notification/v1"
//   ],
//   "id": "urn:uuid:" + generateAttributeId(),
//   "type": "Update",
//   "object": "https://csarven.localhost:8443/foo.html",
//   "state": "128f-MtYev",
//   "published": "2021-08-05T01:01:49.550Z"
// }

  //TODO: Only process ns/solid/notifications/v1 JSON-LD context.
  // return getGraphFromData(data, options).then(

  if (data['@context'] && data.id && data.type && data.object && data.published) {
    if (options.subjectURI != data.object) {
      console.log('TODO: topic requested != message object ');
    }

    // if (data.type.startsWith('https://www.w3.org/ns/activitystreams#')) {
      //TODO: Move this UI somewhere else

      //TODO: See if createActivityHTML can be generalised/reusable.


      Config.Subscription[data.object]['Notifications'] = Config.Subscription[data.object]['Notifications'] || {};
      //TODO: Max notifications to store. FIFO
      Config.Subscription[data.object]['Notifications'][data.id] = data;
      // Config.Subscription[data.object]['Notifications'][data.id] = g;
// console.log(Config.Subscription[data.object]['Notifications'])

      var nTypes = (Array.isArray(data.type)) ? data.type : [data.type];
      var types = '';
      nTypes.forEach(t => {
        types += types + '<dd><a href="' + t + '">' + t + '</a></dd>';
      })

      var message = [];
      message.push('<details>');
      message.push('<summary>Notification Received</summary>');
      message.push('<dl>');
      message.push('<dt>Identifier</dt><dd><a href="' + data.id  + '">' + data.id + '</a></dd>');
      message.push('<dt>Types</dt>' + types);
      message.push('<dt>Object</dt><dd><a href="' + data.object  + '">' + data.object + '</a></dd>');
      message.push('<dt>Published</dt><dd><time>' + data.published + '</time></dd>');
      message.push('</dl>');
      message.push('</details>');
      message = message.join('');

      message = {
        'content': message,
        'type': 'info',
        'timer': 3000
      }
      addMessageToLog(message, Config.MessageLog);
      showActionMessage(document.body, message);

      // return Promise.resolve(data);
    // }
  }
}

export function connectToWebSocket(url, data) {
  function connect() {
    return new Promise((resolve, reject) => {
// console.log(data)
      var protocols = [data.type];
// protocols = ['solid-0.1'];
// console.log(url, protocols)
      var ws = new WebSocket(url);
      var message;

      ws.onopen = function() {
        message = {'message': 'Connected to ' + url + ' (' + data.type + ').'};
        console.log(message);
// ws.send('sub ' + data.topic);

        // ws.send(JSON.stringify({
        // }));
        resolve(ws);
      };

      ws.onclose = function(e) {
        message = {'message': 'Socket to ' + url + ' is closed.'};
        //TODO: Separate reconnect on connection dropping from intentional close.
        // setTimeout(() => { connect(); }, 1000);
        // var timeout = 250;
        // setTimeout(connect, Math.min(10000,timeout+=timeout));

        console.log(message, e.reason);
      };

      ws.onerror = function(err) {
        console.error('Socket encountered error: ', err.message, 'Closing socket');
        ws.close();

        reject(err);
      };

      ws.onmessage = function(msg) {
// console.log(msg)
        var options = { 'subjectURI': data.topic }
        processNotificationChannelMessage(msg.data, options);
      };
    });
  }

  return connect().then().catch((err) => {
    console.log(err)
  });
}
