import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:staffpurse_app/services/user_facing_error.dart';

void main() {
  group('userFacingError', () {
    test('maps a network failure to a connection message', () {
      final message = userFacingError(const SocketException('Connection refused'));

      expect(message, contains('internet connection'));
    });

    test('maps a timeout to a retry message', () {
      final message = userFacingError(TimeoutException('timed out'));

      expect(message, contains('took too long'));
    });

    test('maps a duplicate registration to the registration message', () {
      final message = userFacingError(Exception('409 conflict'));

      expect(message, contains('already registered'));
    });

    test('maps a rate limit to the rate limit message', () {
      final message = userFacingError(Exception('429 Too Many Requests'));

      expect(message, contains('Too many attempts'));
    });

    test('maps an authentication failure to the session message', () {
      final message = userFacingError(Exception('401 Unauthorized'));

      expect(message, contains('session has expired'));
    });

    test('maps a server failure to the hiccup message', () {
      final message = userFacingError(Exception('503 Service Unavailable'));

      expect(message, contains('hiccup'));
    });

    test('passes an already friendly message through without the prefix', () {
      final message = userFacingError(
        Exception('This build of StaffPurse is out of date'),
      );

      expect(message, 'This build of StaffPurse is out of date');
    });

    test('falls back for an unrecognised error', () {
      final message = userFacingError(
        Exception('boom'),
        fallback: 'Try again later.',
      );

      expect(message, 'Try again later.');
    });
  });
}
