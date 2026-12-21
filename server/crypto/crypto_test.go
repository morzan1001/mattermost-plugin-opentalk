package crypto

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var (
	secret = []byte("0123456789abcdef0123456789abcdef")
	aad    = []byte("user_info_v2_0011223344556677")
)

func TestEncryptDecrypt_RoundTrip(t *testing.T) {
	plaintext := []byte("refresh-token-eyJhbGciOiJSUzI1NiIs...")

	ciphertext, err := Encrypt(secret, plaintext, aad)
	require.NoError(t, err)
	assert.NotContains(t, string(ciphertext), string(plaintext))

	recovered, err := Decrypt(secret, ciphertext, aad)
	require.NoError(t, err)
	assert.Equal(t, plaintext, recovered)
}

func TestEncrypt_NondeterministicCiphertexts(t *testing.T) {
	plaintext := []byte("same plaintext")

	c1, err := Encrypt(secret, plaintext, aad)
	require.NoError(t, err)
	c2, err := Encrypt(secret, plaintext, aad)
	require.NoError(t, err)

	assert.NotEqual(t, c1, c2, "ciphertexts must differ due to fresh nonce")
}

func TestDecrypt_RejectsTamperedCiphertext(t *testing.T) {
	ciphertext, err := Encrypt(secret, []byte("hello"), aad)
	require.NoError(t, err)
	ciphertext[len(ciphertext)-1] ^= 0xff

	_, err = Decrypt(secret, ciphertext, aad)
	assert.ErrorIs(t, err, ErrDecrypt)
}

func TestDecrypt_RejectsCiphertextMovedToAnotherKey(t *testing.T) {
	ciphertext, err := Encrypt(secret, []byte("victim tokens"), []byte("user_info_v2_victim"))
	require.NoError(t, err)

	_, err = Decrypt(secret, ciphertext, []byte("user_info_v2_attacker"))
	assert.ErrorIs(t, err, ErrDecrypt)
}

func TestDecrypt_UsesTheWholeSecret(t *testing.T) {
	long := []byte("0123456789abcdef0123456789abcdef-tail-one")
	ciphertext, err := Encrypt(long, []byte("data"), aad)
	require.NoError(t, err)

	_, err = Decrypt([]byte("0123456789abcdef0123456789abcdef-tail-two"), ciphertext, aad)
	assert.ErrorIs(t, err, ErrDecrypt, "characters after the 32nd must change the key")
}

func TestDecrypt_RejectsTruncatedCiphertext(t *testing.T) {
	_, err := Decrypt(secret, []byte("short"), aad)
	assert.ErrorIs(t, err, ErrDecrypt)
}

func TestEncrypt_RejectsShortSecret(t *testing.T) {
	_, err := Encrypt([]byte("short"), []byte("data"), aad)
	assert.Error(t, err)
	assert.NotErrorIs(t, err, ErrDecrypt)
}
