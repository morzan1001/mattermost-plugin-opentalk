package command

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestBuildHelp_DE_ContainsGermanMarker(t *testing.T) {
	text := buildHelp("de")
	assert.Contains(t, text, "verbinde", "German help should contain 'verbinde'")
}

func TestBuildHelp_EN_ContainsEnglishMarker(t *testing.T) {
	text := buildHelp("en")
	assert.Contains(t, text, "link", "English help should contain 'link'")
}

func TestBuildHelp_EmptyLocale_FallsBackToEnglish(t *testing.T) {
	text := buildHelp("")
	assert.Contains(t, text, "link", "empty locale should fall back to English")
	assert.NotContains(t, text, "verbinde", "empty locale should not return German")
}

func TestBuildHelp_DE_SubLocale_IsGerman(t *testing.T) {
	for _, loc := range []string{"de-AT", "de-CH", "de_DE"} {
		text := buildHelp(loc)
		assert.Contains(t, text, "verbinde", "locale %q should return German help", loc)
	}
}

// TestBuildHelp_ContainsAllSubcommands asserts that every subcommand name
// mentioned in the plugin's autocomplete data also appears in the help text
// (for both DE and EN variants). This prevents help from silently drifting out
// of sync with the actual command surface.
func TestBuildHelp_ContainsAllSubcommands(t *testing.T) {
	subcommands := []string{
		"connect",
		"disconnect",
		"info",
		"start",
		"join",
		"end",
		"dial-in",
		"help",
	}

	for _, locale := range []string{"de", "en"} {
		text := buildHelp(locale)
		for _, sub := range subcommands {
			assert.Contains(t, text, sub,
				"help text (locale=%q) should mention subcommand %q", locale, sub)
		}
	}
}

func TestHelp_IncludesMobileSection(t *testing.T) {
	deOut := buildHelp("de")
	assert.Contains(t, deOut, "Mobil")
	assert.Contains(t, deOut, "Browser",
		"German mobile section must mention that the call opens in the browser")

	enOut := buildHelp("en")
	assert.Contains(t, enOut, "On mobile")
	assert.Contains(t, enOut, "browser",
		"English mobile section must mention that the call opens in the browser")
}

func TestHelp_MobileButtonsMatchTheCallPost(t *testing.T) {
	de := buildHelp("de")
	assert.Contains(t, de, "*Anruf beenden* (nur der Gastgeber")
	assert.Contains(t, de, "Direkt- und Gruppenunterhaltungen zusätzlich *Ablehnen*")

	en := buildHelp("en")
	assert.Contains(t, en, "*End call* button (only the host")
	assert.Contains(t, en, "direct and group message calls, a *Decline* button")
}

func TestBuildHelp_CallWordingStatusAliasAndFallback(t *testing.T) {
	de := buildHelp("de")
	assert.Contains(t, de, "**OpenTalk-Plugin – Befehle**")
	assert.Contains(t, de, "Kanal")
	assert.Contains(t, de, "Gastgeber")
	assert.Contains(t, de, "/opentalk status")
	assert.Contains(t, de, "Browser-Link als Fallback")
	assert.Contains(t, de, "*Anruf beenden*")
	assert.NotContains(t, de, "ring")

	en := buildHelp("en")
	assert.Contains(t, en, "**OpenTalk plugin – commands**")
	assert.Contains(t, en, "call")
	assert.Contains(t, en, "/opentalk status")
	assert.Contains(t, en, "browser link as a fallback")
	assert.Contains(t, en, "*End call*")
	assert.NotContains(t, en, "ring")
}
